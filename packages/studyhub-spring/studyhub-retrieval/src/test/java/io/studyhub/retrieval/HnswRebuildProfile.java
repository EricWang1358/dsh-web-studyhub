package io.studyhub.retrieval;

import com.github.jelmerk.hnswlib.core.DistanceFunction;
import com.github.jelmerk.hnswlib.core.DistanceFunctions;
import com.github.jelmerk.hnswlib.core.Item;
import com.github.jelmerk.hnswlib.core.hnsw.HnswIndex;
import java.io.BufferedOutputStream;
import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.DigestOutputStream;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.DriverManager;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Properties;
import java.util.function.Function;

/** Opt-in offline profiler. Run each mode in a fresh JVM against the same fixture. */
public final class HnswRebuildProfile {
    private static final int SIZE = 10_000;
    private static final int DIMENSIONS = 384;
    private static final int LIMIT = 10;
    private static final int M = 16, EF = 100, EF_CONSTRUCTION = 160;
    private static final String LIBRARY = "benchmark", COURSE = "candidate-v1";
    private static final String RESTART_FILE = "trusted-float-graph.bin";
    private static final int MAX_RESTART_BYTES = 32 * 1024 * 1024;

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
        if (args.length < 4 || args.length != ("graph-reload".equals(args[0]) ? 5 : 4)) {
            throw new IllegalArgumentException("Usage: MODE DB MODEL_DIR REPORT_DIR [TRUSTED_SAVE_SHA256]");
        }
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
            case "graph-save" -> profile.profileRestart(database, null);
            case "graph-reload" -> profile.profileRestart(database, args[4]);
            case "integrated" -> profile.integrated(database, model);
            case "depth" -> profile.candidateDepths(database);
            default -> throw new IllegalArgumentException("Unknown mode " + args[0]);
        }
    }

    private void sample(String phase, double millis) throws Exception {
        var path = Files.createTempFile(reports, "rss-", ".jfr");
        try {
            double rss = RetrievalBenchmarkTest.residentBytes(path) / 1048576.0;
            Runtime runtime = Runtime.getRuntime();
            double heap = (runtime.totalMemory() - runtime.freeMemory()) / 1048576.0;
            System.out.printf(Locale.ROOT,
                    "%s ms=%.3f rssMiB=%.1f heapUsedMiB=%.1f heapCommittedMiB=%.1f heapMaxMiB=%.1f%n",
                    phase, millis, rss, heap, runtime.totalMemory() / 1048576.0, runtime.maxMemory() / 1048576.0);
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
        try (var db = openReadOnly(file)) {
            db.setAutoCommit(false);
            requireFixtureRevision(db);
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

    private static Connection openReadOnly(Path file) throws Exception {
        return DriverManager.getConnection("jdbc:sqlite:" + file.toAbsolutePath().toUri() + "?mode=ro");
    }

    private static void requireFixtureRevision(Connection db) throws Exception {
        try (var revision = db.prepareStatement("SELECT value FROM revisions WHERE library=? AND course=?")) {
            revision.setString(1, LIBRARY);
            revision.setString(2, COURSE);
            try (var rows = revision.executeQuery()) {
                if (!rows.next() || rows.getLong(1) != SIZE) throw new IllegalStateException("Unexpected fixture revision");
            }
        }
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
        var graph = build(vectors, distance);
        sample("hnsw-build", elapsed(start));

        var queries = readQueries(convert);
        for (V query : queries) graph.findNearest(query, LIMIT);
        sampleQueries(graph, queries, kind);
    }

    private <V> List<V> readQueries(Function<float[], V> convert) throws Exception {
        var queries = new ArrayList<V>(200);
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
        return queries;
    }

    private static <V> HnswIndex<String, V, Vector<V>, Float> build(List<Vector<V>> vectors,
                                                                 DistanceFunction<V, Float> distance) {
        HnswIndex<String, V, Vector<V>, Float> graph = HnswIndex.newBuilder(DIMENSIONS, distance, SIZE)
                .withM(M).withEf(EF).withEfConstruction(EF_CONSTRUCTION).build();
        vectors.forEach(graph::add);
        if (graph.size() != SIZE) throw new IllegalStateException("Unexpected graph size");
        return graph;
    }

    private <V> void sampleQueries(HnswIndex<String, V, Vector<V>, Float> graph, List<V> queries, String kind) throws Exception {
        var latencies = new ArrayList<Double>();
        var hits = new ArrayList<String>();
        for (V query : queries) {
            long start = System.nanoTime();
            var result = graph.findNearest(query, LIMIT);
            latencies.add(elapsed(start));
            hits.add(String.join("\t", result.stream().map(hit -> hit.item().id()).toList()));
        }
        sample("hnsw-warm-p95", p95(latencies));
        Files.write(reports.resolve(kind + "-hits.tsv"), hits);
    }

    private String restartIdentity(Path database) throws Exception {
        // This fixture is immutable during the trial. Its path, revision and embedding identity are part of the handoff.
        return "studyhub-hnsw-profile-v1|" + database.toRealPath() + "|" + LIBRARY + "|" + COURSE + "|" + SIZE
                + "|" + modelIdentity + "|float-cosine|" + DIMENSIONS + "|" + M + "|" + EF + "|" + EF_CONSTRUCTION;
    }

    private void profileRestart(Path database, String trustedDigest) throws Exception {
        var queries = readQueries(Function.identity());
        String identity = restartIdentity(database);
        long start = System.nanoTime();
        HnswIndex<String, float[], Vector<float[]>, Float> graph;
        if (trustedDigest == null) {
            graph = build(readVectors(database, Function.identity()), DistanceFunctions.FLOAT_COSINE_DISTANCE);
        } else {
            try (var db = openReadOnly(database)) { requireFixtureRevision(db); }
            graph = reloadGraph(identity, trustedDigest);
        }
        double prepareMs = elapsed(start);
        long queryStart = System.nanoTime();
        var firstHits = graph.findNearest(queries.getFirst(), LIMIT);
        double firstMs = elapsed(queryStart);
        double readyAndFirstMs = elapsed(start);
        if (firstHits.size() != LIMIT) throw new IllegalStateException("Incomplete first query");
        System.out.printf(Locale.ROOT, "graph-ready ms=%.3f first-vector ms=%.3f%n", prepareMs, firstMs);
        sample("graph-ready-and-first", readyAndFirstMs);
        for (float[] query : queries) graph.findNearest(query, LIMIT);
        sampleQueries(graph, queries, trustedDigest == null ? "graph-save" : "graph-reload");
        if (trustedDigest == null) {
            saveGraph(graph, identity);
        } else {
            long mismatch = Files.mismatch(reports.resolve("graph-save-hits.tsv"), reports.resolve("graph-reload-hits.tsv"));
            if (mismatch != -1) throw new IllegalStateException("Reload changed the ordered query results at byte " + mismatch);
        }
    }

    private void saveGraph(HnswIndex<String, float[], Vector<float[]>, Float> graph, String identity) throws Exception {
        var temporary = Files.createTempFile(reports, "float-graph-", ".tmp");
        var digest = MessageDigest.getInstance("SHA-256");
        long start = System.nanoTime();
        try {
            try (var out = new DataOutputStream(new BufferedOutputStream(
                    new DigestOutputStream(Files.newOutputStream(temporary), digest)))) {
                out.writeUTF(identity);
                graph.save(out);
            }
            long bytes = Files.size(temporary);
            if (bytes > MAX_RESTART_BYTES) throw new IllegalStateException("Graph exceeds the fixture byte limit");
            Files.move(temporary, reports.resolve(RESTART_FILE), StandardCopyOption.ATOMIC_MOVE);
            System.out.printf(Locale.ROOT, "graph-save ms=%.3f bytes=%d sha256=%s%n",
                    elapsed(start), bytes, HexFormat.of().formatHex(digest.digest()));
        } finally { Files.deleteIfExists(temporary); }
    }

    private HnswIndex<String, float[], Vector<float[]>, Float> reloadGraph(String identity, String trustedDigest) throws Exception {
        byte[] expected = HexFormat.of().parseHex(trustedDigest);
        if (expected.length != 32) throw new IllegalArgumentException("Expected the save process SHA-256");
        byte[] bytes;
        try (var file = Files.newInputStream(reports.resolve(RESTART_FILE))) {
            bytes = file.readNBytes(MAX_RESTART_BYTES + 1);
        }
        if (bytes.length > MAX_RESTART_BYTES || !MessageDigest.isEqual(expected, MessageDigest.getInstance("SHA-256").digest(bytes))) {
            throw new IllegalStateException("Graph artifact size or checksum mismatch");
        }
        // HnswIndex uses Java object serialization. Only admit the exact bytes from this trial's trusted save process.
        try (var in = new DataInputStream(new ByteArrayInputStream(bytes))) {
            if (!identity.equals(in.readUTF())) throw new IllegalStateException("Graph fixture identity mismatch");
            HnswIndex<String, float[], Vector<float[]>, Float> graph = HnswIndex.load(in);
            if (graph.size() != SIZE || graph.getDimensions() != DIMENSIONS || graph.getM() != M
                    || graph.getEf() != EF || graph.getEfConstruction() != EF_CONSTRUCTION) {
                throw new IllegalStateException("Unexpected graph shape");
            }
            return graph;
        }
    }

    private void candidateDepths(Path database) throws Exception {
        try (var connection = openReadOnly(database)) { requireFixtureRevision(connection); }
        var probes = CandidatePoolBenchmarkTest.profileProbes();
        var vectors = readQueries(Function.identity());
        var vectorsByQuery = new HashMap<String, float[]>();
        for (int i = 0; i < probes.size(); i++) {
            if (vectorsByQuery.put(probes.get(i).query(), vectors.get(i)) != null) {
                throw new IllegalStateException("Duplicate query in the frozen fixture");
            }
        }
        var encoder = new SentenceEncoder() {
            @Override public String identity() { return modelIdentity; }
            @Override public int dimensions() { return DIMENSIONS; }
            @Override public float[] encode(String text) {
                var vector = vectorsByQuery.get(text);
                if (vector == null) throw new IllegalArgumentException("Query outside the frozen fixture");
                return vector;
            }
        };

        int[] depths = {10, 60, 120, 300, 600};
        boolean reverse = Boolean.getBoolean("studyhub.profile.reverseDepthOrder");
        var scope = new HybridIndex.Scope(LIBRARY, COURSE);
        var rows = new ArrayList<String>();
        rows.add("probe\tgroup\tdepth\tms\tlexicalHits\tvectorHits\tunionHits\ttop10Hits\tunionRelevant\torderedTop10");
        try (var index = new HybridIndex(database, encoder)) {
            for (var probe : probes) {
                for (int depth : depths) index.search(scope, probe.query(), LIMIT, depth, null);
            }
            for (int row = 0; row < probes.size(); row++) {
                var probe = probes.get(row);
                for (int offset = 0; offset < depths.length; offset++) {
                    int lane = Math.floorMod(row + (reverse ? -offset : offset), depths.length);
                    rows.add(depthRow(index, scope, probe, depths[lane]));
                }
            }
        }
        Files.write(reports.resolve("candidate-depth.tsv"), rows);
    }

    private static String depthRow(HybridIndex index, HybridIndex.Scope scope, CandidatePoolBenchmarkTest.Probe probe,
                                   int depth) throws Exception {
        long start = System.nanoTime();
        var hits = index.search(scope, probe.query(), LIMIT, depth, null);
        double millis = elapsed(start);
        var relevant = probe.relevant();
        var union = new HashSet<String>();
        var laneHits = new int[2];
        var observed = index.search(scope, probe.query(), LIMIT, depth, (lexical, vector) -> {
            laneHits[0] = (int) lexical.stream().filter(relevant::contains).count();
            laneHits[1] = (int) vector.stream().filter(relevant::contains).count();
            union.addAll(lexical);
            union.addAll(vector);
        });
        if (!hits.equals(observed)) throw new IllegalStateException("Candidate observer changed the result");
        var unionRelevant = relevant.stream().filter(union::contains).sorted().toList();
        var ordered = hits.stream().map(HybridIndex.Hit::sourceId).toList();
        int returned = (int) ordered.stream().distinct().filter(relevant::contains).count();
        return String.format(Locale.ROOT, "%s\t%s\t%d\t%.3f\t%d\t%d\t%d\t%d\t%s\t%s",
                probe.id(), probe.group(), depth, millis, laneHits[0], laneHits[1], unionRelevant.size(),
                returned, String.join(",", unionRelevant), String.join(",", ordered));
    }

    private void integrated(Path database, Path model) throws Exception {
        var probes = CandidatePoolBenchmarkTest.profileProbes();
        var scope = new HybridIndex.Scope(LIBRARY, COURSE);
        long start = System.nanoTime();
        try (var encoder = MiniLmEncoder.open(model); var index = new HybridIndex(database, encoder)) {
            double openMs = elapsed(start);
            sample("onnx-sqlite-open", openMs);
            start = System.nanoTime();
            var first = index.search(scope, probes.getFirst().query(), LIMIT);
            double firstMs = elapsed(start);
            if (first.size() != LIMIT) throw new IllegalStateException("Incomplete candidate fixture");
            sample("integrated-first", firstMs);
            System.out.printf(Locale.ROOT, "integrated-open-and-first ms=%.3f%n", openMs + firstMs);
            for (var probe : probes) index.search(scope, probe.query(), LIMIT);
            var latencies = new ArrayList<Double>();
            var orderedHits = new ArrayList<List<String>>();
            for (var probe : probes) {
                start = System.nanoTime();
                var hits = index.search(scope, probe.query(), LIMIT);
                latencies.add(elapsed(start));
                orderedHits.add(hits.stream().map(HybridIndex.Hit::sourceId).toList());
            }
            sample("integrated-warm-p95", p95(latencies));
            writeIntegratedHits(probes, orderedHits);
        }
    }

    private void writeIntegratedHits(List<CandidatePoolBenchmarkTest.Probe> probes,
                                     List<List<String>> orderedHits) throws Exception {
        var rows = new ArrayList<String>();
        rows.add("probe\tgroup\torderedHits\tlabeledHits\tlabels");
        int relevant = 0, matched = 0;
        for (int i = 0; i < probes.size(); i++) {
            var probe = probes.get(i);
            var ids = orderedHits.get(i);
            int hits = (int) ids.stream().distinct().filter(probe.relevant()::contains).count();
            relevant += probe.relevant().size();
            matched += hits;
            rows.add(probe.id() + "\t" + probe.group() + "\t" + String.join(",", ids) + "\t" + hits + "\t" + probe.relevant().size());
        }
        Files.write(reports.resolve("integrated-hits.tsv"), rows);
        System.out.printf(Locale.ROOT, "integrated-recall-at-10 hits=%d relevant=%d recall=%.4f%n",
                matched, relevant, (double) matched / relevant);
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
