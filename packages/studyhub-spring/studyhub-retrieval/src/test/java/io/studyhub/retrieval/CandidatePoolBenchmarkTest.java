package io.studyhub.retrieval;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.zip.ZipFile;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.junit.jupiter.api.io.TempDir;

import static org.junit.jupiter.api.Assertions.assertEquals;

@EnabledIfSystemProperty(named = "studyhub.candidate-benchmark", matches = "true")
class CandidatePoolBenchmarkTest {
    private static final String SOURCE_SHA = "f59f0a396877013bb75063f2ed69a6cf510f705b";
    private static final String FIXTURE_SHA = "c7fc13f12e905ef2ad9eeda214503522e81bb632be224a08e7e2de09e49b1ded";
    private static final int LIMIT = 10;
    private static final int WIDE_LIMIT = Math.max(60, LIMIT * 6);
    private static final int[] SIZES = {1_000, 10_000};
    private static final String[] QUERY_TEMPLATES = {
        "What causes %s?", "How can I diagnose %s?", "Why should we test for %s?",
        "Which evidence helps explain %s?", "怎样排查%s？", "怎么验证%s已经解决？",
        "为什么会出现%s？", "复盘%s时应收集哪些线索？",
        "How would you verify %s before release? %s", "排查%s时应怎样验证%s？"
    };
    private static final String[] PASSAGE_TEMPLATES = {
        "The failure report describes %s. %s",
        "The reproduction suite checks %s. %s",
        "The engineering playbook covers %s. %s",
        "A design review considered %s. %s",
        "The acceptance exercise demonstrates %s. %s",
        "故障复盘里记录了%s。%s",
        "验收脚本用于检查%s。%s",
        "团队手册介绍了%s。%s",
        "设计评审带来了%s的问题。%s",
        "排查演练重现了%s。%s"
    };

    private record Passage(String id, String text) { }
    private record Probe(String id, String group, String query, Set<String> relevant) { }
    private record Measurement(Set<String> lexical, Set<String> vector, Set<String> finalHits, double ms) {
        Set<String> union() {
            var result = new HashSet<>(lexical);
            result.addAll(vector);
            return result;
        }
    }
    private record Trial(Probe probe, Measurement base, Measurement wide) { }

    @Test void compareCandidateDepths(@TempDir Path temporary) throws Exception {
        var passages = new ArrayList<Passage>();
        var probes = new ArrayList<Probe>();
        readJudgedCases(passages, probes);
        assertEquals(200, probes.size());
        assertEquals(2_000, probes.stream().mapToInt(probe -> probe.relevant().size()).sum());
        addBackground(passages, temporary.resolve("background.zip"));
        int upperNumerator = probes.stream().mapToInt(probe -> Math.min(LIMIT, probe.relevant().size())).sum();
        double upper = (double) upperNumerator / (probes.size() * LIMIT);
        var digest = MessageDigest.getInstance("SHA-256");
        passages.forEach(passage -> digest.update((passage.id() + "\t" + passage.text() + "\n").getBytes(StandardCharsets.UTF_8)));
        probes.forEach(probe -> digest.update((probe.id() + "\t" + probe.query() + "\t"
                + probe.relevant().stream().sorted().toList() + "\n").getBytes(StandardCharsets.UTF_8)));
        String fixtureDigest = HexFormat.of().formatHex(digest.digest());
        assertEquals(FIXTURE_SHA, fixtureDigest);
        System.out.printf(Locale.ROOT, "source=%s fixture=v1 SHA256=%s upperRecall@10=%.4f java=%s os=%s cpu=%s cores=%d%n",
                SOURCE_SHA, fixtureDigest, upper, System.getProperty("java.runtime.version"),
                System.getProperty("os.name"), System.getenv("PROCESSOR_IDENTIFIER"), Runtime.getRuntime().availableProcessors());

        var scope = new HybridIndex.Scope("benchmark", "candidate-v1");
        var rows = new ArrayList<String>();
        rows.add("passages,probe,group,baseLexical,baseVector,baseUnion,baseFinal,baseMs,wideLexical,wideVector,wideUnion,wideFinal,wideMs,recovered,lost,wideMissing,wideCandidateNotFinal");
        try (var encoder = MiniLmEncoder.open(Path.of(System.getProperty("studyhub.model-dir", "target/model")));
             var index = new HybridIndex(temporary.resolve("candidate.sqlite"), encoder)) {
            int inserted = 0;
            for (int size : SIZES) {
                long indexStart = System.nanoTime();
                for (; inserted < size; inserted++) {
                    var passage = passages.get(inserted);
                    index.put(scope, passage.id(), passage.text());
                }
                double indexMs = elapsedMs(indexStart);
                long firstStart = System.nanoTime();
                index.search(scope, probes.getFirst().query(), LIMIT);
                double firstMs = elapsedMs(firstStart);
                // Give both orderings a complete warm pass before recording timings.
                for (var probe : probes) {
                    index.search(scope, probe.query(), LIMIT, LIMIT, null);
                    index.search(scope, probe.query(), LIMIT, WIDE_LIMIT, null);
                }
                var trials = new ArrayList<Trial>();
                for (int i = 0; i < probes.size(); i++) {
                    Probe probe = probes.get(i);
                    boolean baseFirst = i % 2 == 0;
                    var first = measure(index, scope, probe.query(), baseFirst ? LIMIT : WIDE_LIMIT);
                    var second = measure(index, scope, probe.query(), baseFirst ? WIDE_LIMIT : LIMIT);
                    var trial = new Trial(probe, baseFirst ? first : second, baseFirst ? second : first);
                    trials.add(trial);
                    rows.add(csv(size, trial));
                }
                long resident = RetrievalBenchmarkTest.residentBytes(temporary.resolve("candidate-rss-" + size + ".jfr"));
                System.out.printf(Locale.ROOT, "passages=%d rssMiB=%.1f indexedBatchMs=%.2f rebuildFirstMs=%.2f%n",
                        size, resident / 1048576.0, indexMs, firstMs);
                for (String group : List.of("all", "en", "zh", "mixed")) {
                    var grouped = trials.stream().filter(trial -> group.equals("all") || group.equals(trial.probe.group())).toList();
                    summarize(group, grouped);
                }
            }
        }
        String output = System.getProperty("studyhub.candidate-output");
        if (output != null) {
            Path target = Path.of(output).toAbsolutePath();
            Files.createDirectories(target.getParent());
            Files.write(target, rows);
        }
    }

    private static void readJudgedCases(List<Passage> passages, List<Probe> probes) throws Exception {
        try (var source = CandidatePoolBenchmarkTest.class.getResourceAsStream("candidate-topics.tsv")) {
            var lines = new String(source.readAllBytes(), StandardCharsets.UTF_8).lines().filter(line -> !line.startsWith("#")).toList();
            for (String line : lines) {
                String[] columns = line.split("\t", -1);
                assertEquals(7, columns.length, line);
                String id = columns[0];
                var relevant = new HashSet<String>();
                for (int i = 0; i < PASSAGE_TEMPLATES.length; i++) {
                    String passageId = "judged:" + id + ":" + (i + 1);
                    boolean english = i < 5;
                    passages.add(new Passage(passageId, PASSAGE_TEMPLATES[i].formatted(columns[english ? 3 : 4], columns[english ? 5 : 6])));
                    relevant.add(passageId);
                }
                for (int i = 0; i < QUERY_TEMPLATES.length; i++) {
                    String group = i < 4 ? "en" : i < 8 ? "zh" : "mixed";
                    String query = switch (group) {
                        case "en" -> QUERY_TEMPLATES[i].formatted(columns[1]);
                        case "zh" -> QUERY_TEMPLATES[i].formatted(columns[2]);
                        default -> QUERY_TEMPLATES[i].formatted(i == 8 ? columns[1] : columns[2], i == 8 ? columns[2] : columns[1]);
                    };
                    probes.add(new Probe(id + "-" + (i + 1), group, query, Set.copyOf(relevant)));
                }
            }
        }
    }

    private static void addBackground(List<Passage> passages, Path archive) throws Exception {
        var process = new ProcessBuilder("git", "archive", "--format=zip", "--output=" + archive,
                SOURCE_SHA, "docs", "references", "skills", "changes")
                .directory(Path.of("../../..").toRealPath().toFile()).inheritIO().start();
        assertEquals(0, process.waitFor(), "Unable to archive the pinned benchmark source");
        var seen = new HashSet<String>();
        int target = SIZES[SIZES.length - 1];
        try (var zip = new ZipFile(archive.toFile())) {
            var markdown = zip.stream().filter(entry -> entry.getName().endsWith(".md"))
                    .sorted(java.util.Comparator.comparing(java.util.zip.ZipEntry::getName)).toList();
            outer: for (var entry : markdown) {
                try (var source = zip.getInputStream(entry)) {
                    var lines = new String(source.readAllBytes(), StandardCharsets.UTF_8).lines().toList();
                    for (int i = 0; i < lines.size(); i++) {
                        String passage = lines.get(i).strip();
                        if (passage.length() < 48) continue;
                        int length = Math.min(passage.codePointCount(0, passage.length()), 500);
                        passage = passage.substring(0, passage.offsetByCodePoints(0, length));
                        if (!seen.add(passage)) continue;
                        passages.add(new Passage(entry.getName() + "#" + (i + 1), passage));
                        if (passages.size() == target) break outer;
                    }
                }
            }
        }
        assertEquals(target, passages.size(), "Pinned background corpus has too few entries");
    }

    private static Measurement measure(HybridIndex index, HybridIndex.Scope scope, String query, int depth) throws Exception {
        long start = System.nanoTime();
        index.search(scope, query, LIMIT, depth, null);
        double durationMs = elapsedMs(start);
        var lexical = new HashSet<String>();
        var vector = new HashSet<String>();
        var hits = index.search(scope, query, LIMIT, depth, (text, dense) -> {
            lexical.addAll(text);
            vector.addAll(dense);
        });
        var finalHits = new HashSet<String>();
        hits.forEach(hit -> finalHits.add(hit.sourceId()));
        return new Measurement(lexical, vector, finalHits, durationMs);
    }

    private static double elapsedMs(long start) {
        return (System.nanoTime() - start) / 1e6;
    }

    private static int count(Set<String> actual, Set<String> other) {
        return (int) actual.stream().filter(other::contains).count();
    }

    private static int recovered(Trial trial) {
        return count(trial.wide.union(), trial.probe.relevant) - countCommonCandidates(trial);
    }

    private static int lost(Trial trial) {
        return count(trial.base.union(), trial.probe.relevant) - countCommonCandidates(trial);
    }

    private static int countCommonCandidates(Trial trial) {
        Set<String> before = trial.base.union();
        Set<String> after = trial.wide.union();
        return (int) trial.probe.relevant.stream().filter(id -> before.contains(id) && after.contains(id)).count();
    }

    private static String csv(int size, Trial trial) {
        Set<String> relevant = trial.probe.relevant;
        return String.format(Locale.ROOT, "%d,%s,%s,%s,%s,%d,%d,%d,%d", size, trial.probe.id, trial.probe.group,
                counts(trial.base, relevant), counts(trial.wide, relevant), recovered(trial), lost(trial),
                relevant.size() - count(trial.wide.union(), relevant),
                count(trial.wide.union(), relevant) - count(trial.wide.finalHits, relevant));
    }

    private static String counts(Measurement measure, Set<String> relevant) {
        return String.format(Locale.ROOT, "%d,%d,%d,%d,%.3f", count(measure.lexical, relevant),
                count(measure.vector, relevant), count(measure.union(), relevant), count(measure.finalHits, relevant), measure.ms);
    }

    private static void summarize(String group, List<Trial> trials) {
        int labels = trials.stream().mapToInt(trial -> trial.probe.relevant.size()).sum();
        System.out.printf(Locale.ROOT, "%s queries=%d labels=%d base[%s] wide[%s] recovered=%d lost=%d wideMissing=%d wideCandidateNotFinal=%d%n",
                group, trials.size(), labels, summary(trials, false, labels), summary(trials, true, labels),
                trials.stream().mapToInt(CandidatePoolBenchmarkTest::recovered).sum(),
                trials.stream().mapToInt(CandidatePoolBenchmarkTest::lost).sum(),
                labels - trials.stream().mapToInt(trial -> count(trial.wide.union(), trial.probe.relevant)).sum(),
                trials.stream().mapToInt(trial -> count(trial.wide.union(), trial.probe.relevant)
                        - count(trial.wide.finalHits, trial.probe.relevant)).sum());
    }

    private static String summary(List<Trial> trials, boolean wide, int labels) {
        int lexical = 0;
        int vector = 0;
        int union = 0;
        int finals = 0;
        var timings = new ArrayList<Double>();
        for (var trial : trials) {
            var measurement = wide ? trial.wide : trial.base;
            var relevant = trial.probe.relevant;
            lexical += count(measurement.lexical, relevant);
            vector += count(measurement.vector, relevant);
            union += count(measurement.union(), relevant);
            finals += count(measurement.finalHits, relevant);
            timings.add(measurement.ms);
        }
        timings.sort(Double::compare);
        double p95 = timings.get((int) Math.ceil(0.95 * timings.size()) - 1);
        return String.format(Locale.ROOT, "lexical=%.4f vector=%.4f union=%.4f final=%.4f p95Ms=%.2f",
                lexical / (double) labels, vector / (double) labels, union / (double) labels, finals / (double) labels, p95);
    }
}
