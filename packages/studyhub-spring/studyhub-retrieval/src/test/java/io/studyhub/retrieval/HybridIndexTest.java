package io.studyhub.retrieval;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.ConcurrentModificationException;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.junit.jupiter.api.Assertions.*;

class HybridIndexTest {
    private static final HybridIndex.Scope BIO = new HybridIndex.Scope("库-a", "biology");

    private static class TestEncoder implements SentenceEncoder {
        int calls;
        @Override public String identity() { return "test-3"; }
        @Override public int dimensions() { return 3; }
        @Override public float[] encode(String text) throws IOException {
            calls++;
            if (text.equals("bad")) throw new IOException("Offline");
            if (text.contains("enzyme") || text.contains("蛋白")) return new float[]{1, 0, 0};
            if (text.contains("cell")) return new float[]{0, 1, 0};
            return new float[]{0, 0, 1};
        }
    }

    @Test void exactScopeBeforeBothRankersAndAcrossRestarts(@TempDir Path temporary) throws Exception {
        Path file = temporary.resolve("index 数据库.sqlite");
        var otherCourse = new HybridIndex.Scope("库-a", "history");
        var otherLibrary = new HybridIndex.Scope("库-b", "biology");
        var encoder = new TestEncoder();
        try (var index = new HybridIndex(file, encoder)) {
            index.put(BIO, "shared", "蛋白质催化化学反应");
            index.put(BIO, "unique", "Translation in a cell");
            assertFalse(index.put(BIO, "unique", "Translation in a cell"));
            assertEquals(2, encoder.calls);
            index.put(otherCourse, "shared", "enzyme foreign course");
            for (int i = 0; i < 250; i++) index.put(otherLibrary, "p" + i, "enzyme foreign library");
            var crossLanguage = index.search(BIO, "enzyme", 1).getFirst();
            assertEquals("shared", crossLanguage.sourceId());
            assertNull(crossLanguage.lexicalRank());
            assertEquals(1, crossLanguage.vectorRank());
            var cjk = index.search(BIO, "蛋白", 1).getFirst();
            assertEquals(1, cjk.lexicalRank());
            assertEquals(2.0 / 61, cjk.score());
            assertEquals(2, index.search(BIO, "enzyme", 10).size());
            assertThrows(IOException.class, () -> index.put(BIO, "shared", "bad"));
            assertEquals("蛋白质催化化学反应", index.search(BIO, "enzyme", 1).getFirst().text());
            assertTrue(index.search(new HybridIndex.Scope("empty", "biology"), "enzyme", 10).isEmpty());
        }
        try (var first = new HybridIndex(file, encoder); var second = new HybridIndex(file, encoder)) {
            assertEquals("shared", first.search(BIO, "enzyme", 1).getFirst().sourceId());
            assertTrue(second.put(BIO, "shared", "cell membrane"));
            var replaced = first.search(BIO, "蛋白", 5);
            assertTrue(replaced.stream().allMatch(hit -> hit.lexicalRank() == null), "Obsolete FTS postings");
            assertTrue(second.delete(BIO, "shared"));
            assertFalse(second.delete(BIO, "shared"));
            assertEquals(List.of("unique"), first.search(BIO, "enzyme", 10).stream().map(HybridIndex.Hit::sourceId).toList());
            assertEquals("enzyme foreign course", first.search(otherCourse, "enzyme", 1).getFirst().text());
        }
    }

    @Test void widerCandidatesKeepPublicTopKScopedWithStableTieOrder(@TempDir Path temporary) throws Exception {
        var foreignCourse = new HybridIndex.Scope("库-a", "history");
        var foreignLibrary = new HybridIndex.Scope("库-b", "biology");
        var encoder = new TestEncoder() {
            @Override public float[] encode(String text) throws IOException {
                if (text.equals("enzyme catalyst")) return new float[]{0.8f, 0.6f, 0};
                return super.encode(text);
            }
        };
        try (var index = new HybridIndex(temporary.resolve("scope.sqlite"), encoder)) {
            index.put(BIO, "alpha", "enzyme catalyst");
            index.put(BIO, "beta", "enzyme molecule");
            index.put(BIO, "charlie", "cell translation");
            index.put(foreignCourse, "foreign-course", "enzyme catalyst");
            index.put(foreignLibrary, "foreign-library", "enzyme catalyst");
            var usual = index.search(BIO, "enzyme", 1);
            assertEquals(usual, index.search(BIO, "enzyme", 1, 1, null));
            var wideOne = index.search(BIO, "enzyme", 1, 60, (lexical, semantic) -> {
                assertEquals(Set.of("alpha", "beta"), lexical);
                assertEquals(Set.of("alpha", "beta", "charlie"), semantic);
            });
            assertEquals(1, wideOne.size());
            var wideAll = index.search(BIO, "enzyme", 1000, 6000, null);
            assertEquals(List.of("alpha", "beta", "charlie"), wideAll.stream().map(HybridIndex.Hit::sourceId).toList());
            assertEquals(wideAll.get(0).score(), wideAll.get(1).score());
            assertEquals(wideAll.getFirst(), wideOne.getFirst());
            assertEquals(wideAll, index.search(BIO, "enzyme", 1000, 6000, null));
            assertTrue(index.search(new HybridIndex.Scope("empty", "biology"), "enzyme", 1, 60, null).isEmpty());
            assertThrows(IllegalArgumentException.class, () -> index.search(BIO, "enzyme", 0, 60, null));
            assertThrows(IllegalArgumentException.class, () -> index.search(BIO, "enzyme", 1001, 6000, null));
            assertThrows(IllegalArgumentException.class, () -> index.search(BIO, "enzyme", 10, 9, null));
        }
    }

    @Test void widerCandidatesHonorTheFullOneThousandHitLimit(@TempDir Path temporary) throws Exception {
        try (var index = new HybridIndex(temporary.resolve("maximum.sqlite"), new TestEncoder())) {
            for (int i = 0; i < 1_001; i++) index.put(BIO, "source-" + i, "enzyme catalyst");
            var hits = index.search(BIO, "enzyme", 1_000, 6_000, (lexical, semantic) -> assertEquals(1_001, lexical.size()));
            assertEquals(1_000, hits.size());
            assertEquals(1_000, hits.stream().map(HybridIndex.Hit::sourceId).distinct().count());
        }
    }

    @Test void foreignDatabaseIsUntouched(@TempDir Path temporary) throws Exception {
        Path foreign = temporary.resolve("unrelated.sqlite");
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + foreign); var stmt = connection.createStatement()) {
            stmt.execute("CREATE TABLE user_notes(body TEXT)");
        }
        byte[] previous = Files.readAllBytes(foreign);
        assertThrows(SQLException.class, () -> new HybridIndex(foreign, new TestEncoder()));
        assertArrayEquals(previous, Files.readAllBytes(foreign));
    }

    @Test void deleteFencesAnInFlightFirstEmbedding(@TempDir Path temporary) throws Exception {
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var slow = new TestEncoder() {
            @Override public float[] encode(String text) throws IOException {
                entered.countDown();
                try {
                    if (!release.await(10, TimeUnit.SECONDS)) throw new IOException("Test latch timed out");
                } catch (InterruptedException stopped) {
                    Thread.currentThread().interrupt();
                    throw new IOException(stopped);
                }
                return super.encode(text);
            }
        };
        Path file = temporary.resolve("scoped.sqlite");
        try (var original = new HybridIndex(file, slow); var newer = new HybridIndex(file, new TestEncoder());
             var worker = Executors.newVirtualThreadPerTaskExecutor()) {
            var pending = worker.submit(() -> original.put(BIO, "fresh", "older first embedding"));
            try {
                assertTrue(entered.await(10, TimeUnit.SECONDS));
                assertFalse(newer.delete(BIO, "fresh"), "No posting had been committed yet");
            } finally { release.countDown(); }
            assertInstanceOf(ConcurrentModificationException.class, assertThrows(ExecutionException.class, pending::get).getCause());
            assertTrue(newer.search(BIO, "older", 10).isEmpty());
        }
    }

    @Test void checksumFailurePreventsNativeLoad(@TempDir Path temporary) throws Exception {
        Files.createDirectories(temporary.resolve("onnx"));
        Files.writeString(temporary.resolve("onnx/model_quantized.onnx"), "broken");
        assertThrows(IOException.class, () -> MiniLmEncoder.open(temporary));
    }
}
