# Scoped hybrid retrieval

## Run

From `packages/studyhub-spring`, use Node 22+ and JDK 21.

```sh
node studyhub-retrieval/fetch-model.mjs studyhub-retrieval/target/model
mvn -pl studyhub-retrieval test "-Dstudyhub.real-model=true"
mvn -pl studyhub-contract-tests -am test "-Dstudyhub.real-model=true"
```

Start the Spring gateway with `--studyhub.retrieval.model-dir=<absolute model directory>` to enable these endpoints. The gateway verifies both files before initializing a local inference session. The model and tokenizer together occupy 135,391,039 bytes. The track builds and starts without downloading weights when retrieval is unused. The pinned distributions are listed in [model.properties](src/main/resources/io/studyhub/retrieval/model.properties). The encoder uses the model's tokenizer, attention-mask mean pooling and L2 normalization over up to 128 tokens. The full submitted page is indexed for BM25. [Model and usage](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2)

| Method and path | Parameters | Result |
| --- | --- | --- |
| `PUT /api/retrieval/source` | Query parameters `libraryId`, `courseId`, `sourceId`. Body is UTF-8 `text/plain`. | `{"changed":true}` for a new or updated page. An identical page returns `false`. |
| `GET /api/retrieval/search` | `libraryId`, `courseId`, `query` and optional `limit` from 1 to 100. | Ranked objects with `sourceId`, `text`, fused `score`, `lexicalRank` and `vectorRank`. |
| `DELETE /api/retrieval/source` | `libraryId`, `courseId`, `sourceId`. | `{"deleted":true}` if a page was present. Concurrent, superseded indexing returns HTTP 409. |

Send the gateway's `X-Study-Token` header on each request and URL-encode each parameter. `studyhub.retrieval.max-page-bytes` defaults to 262144. The endpoint checks both declared length and bytes actually received. Search accepts up to 2048 UTF-16 code units. `studyhub.retrieval.max-concurrent` bounds concurrent indexing and search requests. `studyhub.retrieval.inference-threads` sets ONNX CPU threads per session. Both default to 2. Busy workers return HTTP 429. The API stores the derived SQLite database under the platform data directory at `retrieval/pages.sqlite`.

## Index behavior

FTS5 stores normalized words plus unigrams and adjacent bigrams for unspaced CJK text. SQL applies the library and course predicates before the lexical top-k limit. A scope's HNSW graph is constructed exclusively from rows for that library, course and model fingerprint. Updates atomically commit the text, FTS posting, vector and revision to SQLite. A source version prevents a slow embedding from resurrecting a concurrently deleted page. Each query uses one committed snapshot while fusing the two rankings with reciprocal rank fusion (`1 / (60 + rank)`). A source ID resolves within its own scope.

The process retains the four most recently queried scope graphs. The first query after a restart, eviction, or change to that scope rebuilds its graph from persisted vectors. This rebuild and warm-query latency are measured separately. The Java packages for ONNX Runtime 1.20.0 and DJL tokenizers 0.40.0 contain binaries for Linux x86-64/AArch64 and Windows x86-64. A Windows ARM-native JVM requires separately built JNI binaries. The SQLite database stores portable little-endian float vectors.

Real inference and SQLite isolation tests ran on Windows 11 x86-64 with Oracle JDK 21.0.4 and Ubuntu 22.04 x86-64 under WSL with Temurin 21.0.13.1. The Windows gateway contract suite also indexed a Chinese page and retrieved it using an English query over authenticated HTTP, checked foreign-library isolation and deleted the page.

The final desktop JAR also ran offline in an emulated Linux ARM64 Ubuntu container using an AArch64 Temurin 21.0.13+9 JVM. The 384-dimensional English embedding had cosine similarity 0.96759 to its Chinese translation and 0.01431 to an unrelated passage. The English query ranked the Chinese passage first without a lexical match and excluded an exact match in another course. After reopening SQLite, the expected Chinese passage ranked first in both FTS5 and HNSW. The x86-64 Docker host supplied ARM64 emulation. The latency measurements below are from Windows x86-64.

## Reproduce the benchmark

```sh
mvn -pl studyhub-retrieval test "-Dstudyhub.real-model=true" "-Dstudyhub.benchmark=true" "-Dstudyhub.benchmark.pages=10000"
```

The benchmark loads all non-merged entries (58 currently; 57 in the 2026-11-26 run below) from the repository's agent-lessons taxonomy. It adds actual Markdown passages from the repository to reach 1,000 and 10,000 entries in one course. Twelve hand-labeled Chinese and English questions each have one designated taxonomy entry. Recall@10 counts queries that return that entry, and MRR@10 weights its position. Other relevant passages receive no credit under this known-item criterion. The BM25 control searches the same FTS5 postings. Warm p95 includes tokenization, local inference, both searches, fusion and reading the resulting text. It uses 36 requests per size. The first-query measurement includes constructing a fresh graph.

## Windows measurement

The 2026-11-26 run used Windows 11 x86-64, Ryzen 9 7945HX, Oracle JDK 21.0.4 and CPU inference with two intra-op threads. RSS is the full benchmark JVM working set sampled after each query series using JFR's `jdk.ResidentSetSize`. Indexing time includes all committed page embeddings and postings up to the indicated size. Each HNSW graph first builds on demand.

| Passages | BM25 Recall@10 | BM25 MRR@10 | Hybrid Recall@10 | Hybrid MRR@10 | Warm p95 | First query | Indexing | RSS |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 57 | 0.5833 | 0.5167 | 1.0000 | 0.7167 | 10.72 ms | 0.26 s | 1.94 s | 751.7 MiB |
| 1,000 | 0.4167 | 0.2639 | 0.7500 | 0.3497 | 12.95 ms | 0.70 s | 16.61 s | 843.4 MiB |
| 10,000 | 0.2500 | 0.2083 | 0.2500 | 0.2500 | 75.68 ms | 21.39 s | 171.63 s | 1,349.1 MiB |

At 10,000 passages BM25 and hybrid each recovered 3 of 12 designated entries. Hybrid placed all three first. The 21.39-second first query includes reconstructing the course's HNSW graph from its SQLite vectors. The measurements describe repository passages and these twelve questions.

## Reproduce the candidate-depth ablation

Use a checkout with Git commit `f59f0a396877013bb75063f2ed69a6cf510f705b` available locally, Node 22+ to prepare the pinned model artifacts if needed, Maven 3.9.16, and JDK 21. From `packages/studyhub-spring`:

```sh
node studyhub-retrieval/fetch-model.mjs studyhub-retrieval/target/model
mvn -o -B -ntp -pl studyhub-retrieval -Dtest=CandidatePoolBenchmarkTest "-Dstudyhub.candidate-benchmark=true" "-Dstudyhub.candidate-output=target/candidate-v1.csv" test
```

The Maven offline flag assumes dependencies are cached. A pre-fetched model directory can be supplied with `"-Dstudyhub.model-dir=<absolute path>"`. The benchmark uses [pinned model artifacts](src/main/resources/io/studyhub/retrieval/model.properties) and runs local ONNX CPU inference in the test JVM. The optional CSV output path is relative to the retrieval module. Results from the initial Windows run are in the [Spring benchmark report](../README.md#2519-候选池对照).

Fixture v1 combines 9,800 background passages with 200 judged passages in one course. Background lines come from the pinned project snapshot's `changes`, `docs`, `references` and `skills` paths. They are deduplicated after trimming and truncation to 500 code points. The benchmark reads UTF-8 Markdown in path order and keeps lines at least 48 UTF-16 code units long before truncation. The 1,000-entry corpus is a prefix of the 10,000-entry corpus and both contain every judged passage. The background stays in the MIT-licensed source repository and is reproduced from its pinned snapshot.

The [original fixture](src/test/resources/io/studyhub/retrieval/candidate-topics.tsv) is MIT-licensed. Its 20 engineering topics each supply ten query variants and ten judged topical passages. The split is 80 English, 80 Chinese and 40 mixed queries. There are 2,000 positive query–passage pairs over 200 distinct passages. All ten labeled passages for a topic count for each query on that topic. Background passages are unjudged, so topically relevant background can occupy a result slot without adding to Recall@10. Variants share wording and topical labels within a topic. This controlled fixture measures the shortlist and ranking on these labeled engineering scenarios.

Each query has ten positive labels and ten available output slots, so the theoretical maximum is `sum(min(10, positive labels per query)) / 2,000 = 1.0`. The benchmark counts lexical and vector candidates independently, their union, and final Recall@10. The baseline takes ten candidates per lane. The experiment takes `max(60, 6 × limit)` per lane, which is 60 at limit 10. Each uses the same scope, graph, RRF constant and final output size. The CSV also records recovered and lost positive pairs, positive pairs still missing, and positive pairs present in the widened pool but excluded from the final ten.

For each size, the benchmark measures the baseline's first search after the scope graph becomes stale, warms both variants through all 200 queries, and then alternates variant order by query. Warm p95 uses 200 timings per variant. A timed call includes encoding, search, fusion and fetching the returned text. A separate call captures candidate membership. JFR samples the JVM working set after the paired query block. First search and working set are shared-graph process measurements. Both include JVM and native inference resources as applicable. They support reporting the absolute thresholds, while estimating a candidate-depth memory delta would require isolated processes.

## Compare wider candidate depths on the frozen 10,000-passage index

The opt-in `depth` mode reuses the existing SQLite index and the exact embeddings of its 200 queries. It holds the HNSW graph, BM25 query, RRF scoring and final ten slots fixed while testing per-lane depths of 10, 60, 120, 300 and 600. It warms every depth on every query, then rotates which depth goes first and reverses the cycle in the second JVM. The timed search uses a cached query embedding and includes both candidate searches, fusion and fetching the ten returned bodies. A separate untimed call records lane membership and checks that it returned the same ranking. These times exclude ONNX encoding and do not measure cold queries or a depth-specific RSS cost.

Use the JDK, classpath and cached `candidate.sqlite` described in the rebuild profiler commands below. Set `$queries` to the `queries.f32` produced by its `onnx` mode with the pinned model, or reuse the saved file from the same fixture. The query vector file includes model identity and dimensions. The probe reads the 10,000-row fixture revision and runs on a separate SQLite copy per JVM.

```powershell
foreach ($reverse in 'false','true') {
  $trial = New-Item -ItemType Directory (Join-Path $reports "depth-$reverse")
  $copy = Join-Path $trial.FullName 'candidate.sqlite'
  Copy-Item -LiteralPath $database -Destination $copy
  Copy-Item -LiteralPath $queries -Destination (Join-Path $trial.FullName 'queries.f32')
  & $java --enable-preview "-Dstudyhub.profile.reverseDepthOrder=$reverse" -cp $classpath io.studyhub.retrieval.HnswRebuildProfile depth $copy unused $trial.FullName
  if ($LASTEXITCODE -ne 0) { throw "Candidate depth trial failed" }
}
```

Each `candidate-depth.tsv` contains 1,000 rows with per-query timings, lane and union label counts, the union's relevant IDs and the ordered top ten. Divide the union hits by 2,000 to get the maximum Recall@10 permitted by the measured shortlist, because this fixture has ten labels and ten final slots per query. Compare the final label total and ordered result IDs separately. Labels are applied only when scoring each query's result.

On Windows x64 with Oracle JDK 21.0.4, two separate JVMs measured the fixture from `944d591a9c23e3927e029c2024d0e5ef97379803` plus this test-only probe. Both used the SQLite SHA-256 `7f598771e5ab04229f9e79482d2a110045cfdc862ab3c77c8478fc93e43570f4` and query vector SHA-256 `b556bd6619368344eca84824bbb7c6d5c1760ad3534bec85eb3a98b7ce276ed7`.

| Per-lane depth | Union Recall@10 ceiling | Final Recall@10 | Depth-10 results retained, of 2,000 | Cached-query p95, ms |
| ---: | ---: | ---: | ---: | ---: |
| 10 | 0.2260 | 0.1425 | 2,000 | 34.86–35.60 |
| 60 | 0.4840 | 0.1550 | 1,343 | 35.22–35.94 |
| 120 | 0.5960 | 0.1520–0.1525 | 979–980 | 35.63–35.83 |
| 300 | 0.6995–0.7000 | 0.1610 | 893 | 36.33–37.20 |
| 600 | 0.8140 | 0.1660 | 887 | 39.18–39.19 |

Results retained counts ID overlap with depth 10 regardless of rank. Both JVMs agreed on the entire ordering for all 200 queries at depths 10, 60 and 600, for 198 queries at depth 120 and 199 at depth 300. Depth 600 reached 1,628 labels in its shortlist, enough to allow the 0.75 target on this fixture. Fusion put 332 in the ten returned results, leaving 1,296 out. Compared with depth 10, final hits fell from 105 to 88 for English, rose from 118 to 153 for Chinese and rose from 62 to 91 for mixed queries.

Keep the current depth. The 600-candidate setting exceeds the 30 ms warm limit even with cached embeddings. The shortlist gives a fixed pool for evaluating fusion. This fixture leaves the background unjudged, so a ranking comparison should also check relevance beyond its topical labels.

## Reproduce the BM25 query term ablation

From the Spring package root:

```powershell
mvn -o -B -ntp -pl studyhub-retrieval -Dtest=CandidatePoolBenchmarkTest "-Dstudyhub.lexical-benchmark=true" "-Dstudyhub.lexical-output=target/lexical-v1.csv" test
```

This uses the same v1 fixture and the 10,000-passage prefix. Both sides share the same scoped FTS5 postings, BM25 score and source-ID tie break. The probe removes a CJK single-character query term when an adjacent two-character term already contains it anywhere in the query. It keeps other terms, including single characters that have no covering bigram in the query. The fixture covers English and Chinese and stays below the 128-term cap.

The variants warm up and then take turns going first. The measured call fetches 60 lexical IDs and recall also uses its first ten. It excludes query token construction, query encoding, HNSW, fusion and result body retrieval. No model files are needed. The normal runtime keeps its current tokenizer output and search path. [Results](../README.md#中文词元对照)

## Profile the 10,000-passage rebuild

Issue #2519 C2 used the same frozen v1 corpus and 200 queries as the candidate-depth experiment. The export reindexed all 10,000 passages with the locally cached, checksum-verified 384-dimensional MiniLM model. The shared SQLite fixture contains one scope at revision 10,000 for that model identity. Its 10,000 float vectors occupy exactly 15,360,000 payload bytes.

We ran each mode in two separate Windows 11 x64 JVMs on a Ryzen 9 7945HX with Oracle JDK 21.0.4 and two ONNX inference threads. JFR recorded process working set after each phase. The supplemental `os-peak` rows report the largest `Get-Process.PeakWorkingSet64` observed while polling each live process every 100 ms. The last poll can precede the final JFR reading. The table uses JFR. The processes share the operating-system file cache. Only the integration mode opens its own SQLite copy through the production index. The isolated graph modes use the same source order, scope, model, cosine metric and HNSW settings (`M=16`, `ef=100`, `efConstruction=160`). Each already-encoded query vector is identical across the two runs. The second pass reversed the order of the graph modes. [Raw phase readings](verification/hnsw-v1-windows-2026-12-09.csv)

| Phase | Time across the two runs | RSS after phase |
| --- | ---: | ---: |
| JVM and JFR without retrieval resources | — | 97.1–102.6 MiB |
| ONNX session and tokenizer open | 1.41–1.53 s | 699.3–704.1 MiB |
| ONNX only, after 200 encodes | warm p95 5.13–5.87 ms | 715.0–715.2 MiB |
| SQLite scan and float decode | 357–371 ms | 135.8–139.7 MiB |
| Float HNSW build after the scan | 9.54–10.96 s | 390.5–391.4 MiB |
| Float HNSW warm vector search | p95 0.89–0.94 ms | 423.2–423.9 MiB |
| Int8 HNSW build after conversion | 9.55–13.00 s | 314.1–319.6 MiB |
| Int8 HNSW warm vector search | p95 0.80–1.04 ms | 337.3–344.7 MiB |
| Production hybrid first query after restart | 8.34–8.63 s | 860.4–865.8 MiB |
| Production hybrid warm queries | p95 42.14–42.36 ms | 915.6–917.5 MiB |

Int8 used fixed per-vector-component rounding at scale 127 and integer cosine sums. It reduced the isolated graph process's warm RSS by 79–86 MiB, including effects from allocation and garbage collection, and preserved 1,910 of the float graph's 2,000 top-ten candidate slots in both runs. We recomputed each comparison from that pass's final float and int8 output. HNSW construction uses randomized levels. Neither build time nor warm vector p95 improved consistently. The payload reduction alone is just 10.99 MiB, about 1.6% of the 672.1 MiB gap from the earlier benchmark. Moving the same float bytes off-heap redistributes that memory within the process. ONNX alone exceeded the 650 MiB goal in both runs.

The earlier 12.50 s / 1,322.1 MiB reference timed a JVM that had also built the database and run paired search variants. The fresh-process numbers above retain the same fixture and production search path with a different process history. They still miss the 2 s first-query, 30 ms warm p95, and 650 MiB RSS goals. The graph-only top-ten overlap measures candidate stability. Final Recall@10 for a quantized hybrid index remains unmeasured.

Keep the current production representation. The in-memory graph's build phase merits a separate persistence experiment if cold latency remains a priority. A derived graph cache needs an atomic publication tied to the committed scope, SQLite revision, model identity, and graph format. It must discard a stale, incomplete, or corrupt artifact and rebuild from SQLite on reopen. The HNSW library's Java-object serialization needs a trust and compatibility review before using on-disk graph artifacts. This experiment leaves SQLite as the source of truth and adds no new production cache or recovery path.

### Process restart with a saved float graph

On 2026-12-09 UTC, three pairs on Windows 11 x64 build 26300, Ryzen 9 7945HX and Oracle JDK 21.0.4 profiled a saved graph using the 10,000-passage v1 SQLite fixture and the same 200 held query vectors. Each rebuild and reload ran in a new JVM. Rebuild always preceded reload because it produced that trial's graph. The OS file cache could be warm. The probes read the held query vectors before timing and used the same float cosine distance and HNSW settings. [Raw phase measurements](verification/hnsw-v1-restart-windows-2026-12-09.csv)

| Graph operation | Ready, ms | First vector query, ms | Ready and first query, ms | Warm vector query p95, ms | Process RSS after first / after warm, MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Rebuild from SQLite | 7,548–7,674 | 0.866–0.900 | 7,549–7,675 | 0.671–0.791 | 387.8–390.5 / 416.5–419.6 |
| Reload verified artifact | 498–605 | 6.279–6.891 | 505–612 | 0.666–0.839 | 194.3–204.5 / 196.5–203.9 |

Ready time includes SQLite vector reads and graph construction for rebuild, and the SQLite revision read, bounded file read, SHA-256 check and deserialization for reload. JFR samples process working set after the first query and after the warm run. Each reload preserved all 200 ordered top-ten results from its saved graph. Saving took 169–193 ms and used approximately 16.29 MiB on disk per artifact. The graph ready-and-first duration was below 2 seconds in the reload trials. Both modes omit ONNX and the rest of hybrid retrieval. The earlier full production-path cold, warm and RSS gates and final hybrid Recall@10 remain open.

The test profiler loads only the graph bytes emitted by the trial's own save process. The caller passes the digest printed by that process. Reload verifies the exact bytes and a 32 MiB limit before deserialization, and verifies fixture path, scope, revision, model and graph settings. Publication uses an atomic rename in the scratch directory. There is no power-loss durability claim. Negative probes refused an identical database copied to a different path, a stale revision, truncation and an oversized artifact. The source SQLite hash stayed unchanged. Discard a rejected scratch graph and rerun `graph-save` from a fresh valid fixture if needed. Production continues to rebuild from SQLite. Adopting persistence would still need a bounded format suitable for the production trust boundary and a real hybrid A/B with recovery and eviction.

### JVM heap-cap comparison on the full hybrid path

From main `328e636b620f6a75241879054a8d648973f747c4`, we ran two pairs in opposite order on Windows with Oracle JDK 21.0.4 and the same two ONNX threads. Each JVM opened a new copy of the 10,000-passage v1 database and ran the public `HybridIndex.search` on the 200 labeled queries. The OS file cache could be warm. The cap changed the observed initial committed heap from 1,024 to 512 MiB.

| JVM | Open through first search, s | Warm p95, ms | Warm JFR RSS, MiB | OS peak RSS, MiB |
| --- | ---: | ---: | ---: | ---: |
| Default heap | 8.812, 9.216 | 37.898, 68.551 | 954.0, 964.5 | 954.9, 965.5 |
| `-Xmx512m` | 8.844, 9.083 | 40.604, 38.889 | 995.5, 996.4 | 996.6, 997.4 |

Open-through-first sums model and database open and first-search durations, excluding the JFR sampling pause between them. JFR measured warm RSS after one unmeasured pass and one timed pass of the 200 queries. The OS process watcher sampled peak working set every 100 ms. The four ordered result files were byte-identical. Each run retrieved 285 of 2,000 labels for Recall@10 of 0.1425. The English, Chinese and mixed-language groups found 105/800, 118/800 and 62/400 labels respectively. All 2,000 labels were present in the frozen database, with ten per query, so the label ceiling is 1.0. The cap lowered heap commitment but increased measured full-process RSS in both pairs, and the warm timings varied by pair. Keep the current JVM default. This workload remains above the 2.0 s cold, 30 ms warm p95 and 650 MiB limits, and below Recall@10 of 0.75.

### Reproduce on Windows with cached dependencies and model

Run from `packages/studyhub-spring` with Maven 3.9.16 and `JAVA_HOME` set to JDK 21. Set `$model` to the directory holding the pinned artifacts. The seed option expects a new SQLite path. The commands reproduce the timed and JFR phases as text receipts and calculate same-pass overlap. The separate Windows process watcher used for the supplemental peak column is outside this snippet.

```powershell
$model = 'C:/path/to/the/cached/model'
$reports = Join-Path $env:TEMP ('studyhub-hnsw-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $reports | Out-Null
$database = Join-Path $reports 'candidate.sqlite'
mvn -o -B -ntp -pl studyhub-retrieval '-Dtest=CandidatePoolBenchmarkTest' `
  '-Dstudyhub.candidate-benchmark=true' "-Dstudyhub.model-dir=$model" "-Dstudyhub.candidate-seed-db=$database" test
mvn -o -B -ntp -pl studyhub-retrieval dependency:build-classpath '-Dmdep.outputFile=target/profile-classpath.txt'

Push-Location studyhub-retrieval
$classpath = 'target/classes;target/test-classes;' + (Get-Content target/profile-classpath.txt -Raw).Trim()
$java = Join-Path (Join-Path $env:JAVA_HOME 'bin') 'java.exe'
foreach ($pass in 1,2) {
  $folder = Join-Path $reports "pass-$pass"
  New-Item -ItemType Directory -Path $folder | Out-Null
  $integrated = Join-Path $folder 'integrated.sqlite'
  Copy-Item -LiteralPath $database -Destination $integrated
  $graphOrder = if ($pass -eq 1) { 'float','int8' } else { 'int8','float' }
  foreach ($mode in (@('empty','onnx','sqlite') + $graphOrder + 'integrated')) {
    $source = if ($mode -eq 'integrated') { $integrated } else { $database }
    & $java --enable-preview -cp $classpath io.studyhub.retrieval.HnswRebuildProfile $mode $source $model $folder |
      Tee-Object -FilePath (Join-Path $folder "$mode.stdout")
    if ($LASTEXITCODE -ne 0) { throw "Profiler failed: $mode in pass $pass" }
  }
  $float = Get-Content (Join-Path $folder 'float-hits.tsv')
  $int8 = Get-Content (Join-Path $folder 'int8-hits.tsv')
  if ($float.Count -ne 200 -or $int8.Count -ne 200) { throw 'Unexpected graph output' }
  $overlap = 0
  for ($i = 0; $i -lt $float.Count; $i++) {
    $baseline = $float[$i].Split([char]9)
    $overlap += @($int8[$i].Split([char]9) | Where-Object { $baseline -ccontains $_ }).Count
  }
  "pass $pass vectorTop10Overlap=$overlap/2000"
}
Pop-Location
```

Run the heap-cap pairs from the retrieval module with the same `$java`, `$classpath`, `$database`, `$model` and `$reports`. Keep each run's `integrated-hits.tsv` and timing output.

```powershell
Push-Location studyhub-retrieval
$env:DJL_OFFLINE = 'true'
$trialNumber = 0
foreach ($mode in 'default','cap','cap','default') {
  $trialNumber++
  $trial = New-Item -ItemType Directory (Join-Path $reports "heap-$trialNumber-$mode")
  $copy = Join-Path $trial.FullName 'candidate.sqlite'
  Copy-Item -LiteralPath $database -Destination $copy
  $heapFlags = if ($mode -eq 'cap') { @('-Xmx512m') } else { @() }
  & $java --enable-preview @heapFlags -cp $classpath io.studyhub.retrieval.HnswRebuildProfile integrated $copy $model $trial.FullName |
    Tee-Object -FilePath (Join-Path $trial.FullName 'profile.log')
  if ($LASTEXITCODE -ne 0) { throw "Heap probe failed on trial $trialNumber" }
}
Pop-Location
```

To reproduce one restart pair, retain the original `candidate.sqlite` and one `queries.f32` from the commands above. With those files already available, `mvn -o -B -ntp -pl studyhub-retrieval test-compile dependency:build-classpath '-Dmdep.outputFile=target/profile-classpath.txt'` prepares the classpath from `packages/studyhub-spring`. From `studyhub-retrieval`, with the same `$java` and `$classpath`, copy the query file into a new scratch directory for each pair. The restart modes use the held vectors without running ONNX.

```powershell
$queries = Join-Path $reports 'pass-1/queries.f32'
$trial = Join-Path $reports ('restart-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $trial | Out-Null
Copy-Item -LiteralPath $queries -Destination (Join-Path $trial 'queries.f32')
$entry = 'io.studyhub.retrieval.HnswRebuildProfile'
$build = & $java --enable-preview -cp $classpath $entry graph-save $database unused $trial
if ($LASTEXITCODE -ne 0) { throw 'Graph rebuild failed' }
$build
$digest = [regex]::Match(($build -join ' '), 'sha256=([0-9a-f]{64})').Groups[1].Value
if (!$digest) { throw 'Missing trusted save digest' }
& $java --enable-preview -cp $classpath $entry graph-reload $database unused $trial $digest
if ($LASTEXITCODE -ne 0) { throw 'Graph reload or ordered results comparison failed' }
```

## Implementation receipt

WP-S4 reads the existing Node isolation cases in `tests/retrieval-library-isolation.test.mjs`. Documents belong to a library, course and source together. The search index is derived data. Reindexing and deletion target an exact key, and the source library remains the owner of each page. Tests exercise colliding IDs and text across both scope coordinates (C18/C20/C22/C51/C58).

FTS terms and persisted vectors originate from the same page revision. Before computing a new embedding the index checks the text and model identity. Closures must release JDBC, tokenizer and inference resources. The model download is explicit, versioned, time-bounded and verified before use. The benchmark separates first-index cost from repeated searches (C13/C19/C28/C32/C33/C35/C48).
