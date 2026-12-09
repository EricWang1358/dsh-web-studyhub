package io.studyhub.retrieval;

import com.github.jelmerk.hnswlib.core.DistanceFunction;
import com.github.jelmerk.hnswlib.core.DistanceFunctions;
import com.github.jelmerk.hnswlib.core.Item;
import com.github.jelmerk.hnswlib.core.hnsw.HnswIndex;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Properties;
import java.util.function.Function;

/** Opt-in offline profiler. Run each mode in a fresh JVM against the same fixture. */
public final class HnswRebuildProfile {
    private static final int SIZE = 10_000;
    private static final int DIMENSIONS = 384;
    private static final int LIMIT = 10;
    private static final String LIBRARY = "benchmark", COURSE = "candidate-v1";

    private record Vector<V>(String id, V vector) implements Item<String, V> {
        @Override public int dimensions() { return DIMENSIONS; }
    }

    private final Path reports;
    private final String modelIdentity;

    private HnswRebuildProfile(Path reports) throws Exception {
        this.reports = reports;
        var manifest = new Properties();
        try (var stream = MiniLmEncoder.class.getResourceAsStream("model.properties")) {
            manifest.load(stream);
        }
        modelIdentity = manifest.getProperty("model.sha256") + "/" + manifest.getProperty("tokenizer.sha256") + "/mean-l2-128";
    }

    public static void main(String[] args) throws Exception {
        if (args.length != 4) throw new IllegalArgumentException("Usage: MODE DB MODEL_DIR REPORT_DIR");
        var database = Path.of(args[1]);
        var model = Path.of(args[2]);
        var output = Path.of(args[3]);
        Files.createDirectories(output);
        var profile = new HnswRebuildProfile(output);
        System.out.printf("mode=%s java=%s pid=%d%n", args[0], System.getProperty("java.runtime.version"), ProcessHandle.current().pid());
        profile.sample("jvm", 0);
        switch (args[0]) {
            case "empty" -> { }
            case "onnx" -> profile.encode(model);
            case "sqlite" -> profile.sampleSql(database);
            case "float" -> profile.graph(database, Function.identity(), DistanceFunctions.FLOAT_COSINE_DISTANCE, "float");
            case "int8" -> profile.graph(database, HnswRebuildProfile::quantize, HnswRebuildProfile::byteCosine, "int8");
            case "integrated" -> profile.integrated(database, model);
            default -> throw new IllegalArgumentException("Unknown mode " + args[0]);
        }
    }

    private void sample(String phase, double millis) throws Exception {
        var path = Files.createTempFile(reports, "rss-", ".jfr");
        try {
            double rss = RetrievalBenchmarkTest.residentBytes(path) / 1048576.0;
            Runtime runtime = Runtime.getRuntime();
            double heap = (runtime.totalMemory() - runtime.freeMemory()) / 1048576.0;
            System.out.printf(Locale.ROOT, "%s ms=%.3f rssMiB=%.1f heapUsedMiB=%.1f%n", phase, millis, rss, heap);
        } finally { Files.deleteIfExists(path); }
    }

    private void encode(Path model) throws Exception {
        var queries = CandidatePoolBenchmarkTest.profileQueries();
        long start = System.nanoTime();
        try (var encoder = MiniLmEncoder.open(model)) {
            if (!encoder.identity().equals(modelIdentity)) throw new IllegalStateException("Model identity mismatch");
            sample("onnx-open", elapsed(start));
            start = System.nanoTime();
            float[] first = encoder.encode(queries.getFirst());
            sample("onnx-first", elapsed(start));
            var latencies = new ArrayList<Double>();
            try (var out = new DataOutputStream(Files.newOutputStream(reports.resolve("queries.f32")))) {
                out.writeUTF(modelIdentity);
                out.writeInt(queries.size());
                out.writeInt(DIMENSIONS);
                writeVector(out, first);
                for (String query : queries.subList(1, queries.size())) {
                    start = System.nanoTime();
                    float[] vector = encoder.encode(query);
                    latencies.add(elapsed(start));
                    writeVector(out, vector);
                }
            }
            sample("onnx-warm-p95", p95(latencies));
        }
    }

    private static void writeVector(DataOutputStream out, float[] vector) throws Exception {
        for (float value : vector) out.writeFloat(value);
    }

    private <V> List<Vector<V>> readVectors(Path file, Function<float[], V> convert) throws Exception {
        var vectors = new ArrayList<Vector<V>>(SIZE);
        try (var db = DriverManager.getConnection("jdbc:sqlite:" + file.toAbsolutePath().toUri() + "?mode=ro")) {
            db.setAutoCommit(false);
            try (var revision = db.prepareStatement("SELECT value FROM revisions WHERE library=? AND course=?")) {
                revision.setString(1, LIBRARY);
                revision.setString(2, COURSE);
                try (var rows = revision.executeQuery()) {
                    if (!rows.next() || rows.getLong(1) != SIZE) throw new IllegalStateException("Unexpected fixture revision");
                }
            }
            try (var query = db.prepareStatement("""
                    SELECT source, vector FROM pages WHERE library=? AND course=? AND model=? ORDER BY source
                    """)) {
                query.setString(1, LIBRARY);
                query.setString(2, COURSE);
                query.setString(3, modelIdentity);
                try (var rows = query.executeQuery()) {
                    while (rows.next()) {
                        byte[] bytes = rows.getBytes(2);
                        if (bytes.length != DIMENSIONS * Float.BYTES) throw new IllegalStateException("Unexpected vector width");
                        var vector = new float[DIMENSIONS];
                        ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(vector);
                        vectors.add(new Vector<>(rows.getString(1), convert.apply(vector)));
                    }
                }
            }
        }
        if (vectors.size() != SIZE) throw new IllegalStateException("Expected exactly " + SIZE + " matching vectors");
        return vectors;
    }

    private void sampleSql(Path database) throws Exception {
        long start = System.nanoTime();
        var vectors = readVectors(database, Function.identity());
        sample("sqlite-read", elapsed(start));
        System.out.println("vectorPayloadBytes=" + (long) vectors.size() * DIMENSIONS * Float.BYTES);
    }

    private <V> void graph(Path database, Function<float[], V> convert,
                           DistanceFunction<V, Float> distance, String kind) throws Exception {
        long start = System.nanoTime();
        var vectors = readVectors(database, convert);
        sample("sqlite-read-convert", elapsed(start));
        start = System.nanoTime();
        HnswIndex<String, V, Vector<V>, Float> graph = HnswIndex.newBuilder(DIMENSIONS, distance, SIZE)
                .withM(16).withEf(100).withEfConstruction(160).build();
        vectors.forEach(graph::add);
        if (graph.size() != SIZE) throw new IllegalStateException("Unexpected graph size");
        sample("hnsw-build", elapsed(start));

        var queries = new ArrayList<V>();
        try (var in = new DataInputStream(Files.newInputStream(reports.resolve("queries.f32")))) {
            if (!modelIdentity.equals(in.readUTF()) || in.readInt() != 200 || in.readInt() != DIMENSIONS) {
                throw new IllegalStateException("Unexpected query vector identity or shape");
            }
            for (int row = 0; row < 200; row++) {
                var vector = new float[DIMENSIONS];
                for (int axis = 0; axis < DIMENSIONS; axis++) vector[axis] = in.readFloat();
                queries.add(convert.apply(vector));
            }
            if (in.read() != -1) throw new IllegalStateException("Unexpected query vector suffix");
        }
        for (V query : queries) graph.findNearest(query, LIMIT);
        var latencies = new ArrayList<Double>();
        var hits = new ArrayList<String>();
        for (V query : queries) {
            start = System.nanoTime();
            var result = graph.findNearest(query, LIMIT);
            latencies.add(elapsed(start));
            hits.add(String.join("\t", result.stream().map(hit -> hit.item().id()).toList()));
        }
        sample("hnsw-warm-p95", p95(latencies));
        Files.write(reports.resolve(kind + "-hits.tsv"), hits);
    }

    private void integrated(Path database, Path model) throws Exception {
        var queries = CandidatePoolBenchmarkTest.profileQueries();
        var scope = new HybridIndex.Scope(LIBRARY, COURSE);
        long start = System.nanoTime();
        try (var encoder = MiniLmEncoder.open(model); var index = new HybridIndex(database, encoder)) {
            sample("onnx-sqlite-open", elapsed(start));
            start = System.nanoTime();
            var first = index.search(scope, queries.getFirst(), LIMIT);
            if (first.size() != LIMIT) throw new IllegalStateException("Incomplete candidate fixture");
            sample("integrated-first", elapsed(start));
            for (String query : queries) index.search(scope, query, LIMIT);
            var latencies = new ArrayList<Double>();
            for (String query : queries) {
                start = System.nanoTime();
                index.search(scope, query, LIMIT);
                latencies.add(elapsed(start));
            }
            sample("integrated-warm-p95", p95(latencies));
        }
    }

    private static byte[] quantize(float[] source) {
        var values = new byte[source.length];
        for (int i = 0; i < source.length; i++) {
            values[i] = (byte) Math.clamp(Math.round(source[i] * 127), -127, 127);
        }
        return values;
    }

    private static float byteCosine(byte[] a, byte[] b) {
        int dot = 0, aa = 0, bb = 0;
        for (int i = 0; i < a.length; i++) {
            dot += a[i] * b[i];
            aa += a[i] * a[i];
            bb += b[i] * b[i];
        }
        return 1 - (float) (dot / Math.sqrt((double) aa * bb));
    }

    private static double elapsed(long start) { return (System.nanoTime() - start) / 1_000_000.0; }

    private static double p95(List<Double> samples) {
        samples.sort(null);
        return samples.get((int) Math.ceil(0.95 * samples.size()) - 1);
    }
}
