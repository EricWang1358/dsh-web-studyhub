/* Regression tests for issue #1999: bilingual translation glosses and hyphen/space/emphasis/LaTeX variants in longer-name exclusion
   across checklistOf (longerOf), mentions, and judge. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { checklistOf } from '../lib/contexts/generation/book/checklist.js';
import { judge, longerNames, mentions } from '../lib/contexts/generation/book/coverage.js';

const place = (sourceId = 's1', start = 0) => ({ range: 'd~1', doc: 'doc:d', sourceId, start, end: start + 10, quote: 'q', verified: true });
const invItem = (id, name, kind = 'concept', places = [place()]) => ({ id, kind, name, gist: `${name} gist`, places });
const titles = new Map([['doc:d', 'Lecture']]);

test('bilingual English-first longer name excludes shorter bilingual item in checklistOf and judge', () => {
  const inventory = {
    items: [
      invItem('i00000000001', 'Variance (方差)'),
      invItem('i00000000002', 'Covariance (协方差)'),
    ],
  };
  const list = checklistOf(['i00000000001', 'i00000000002'], inventory, { level: 'standard', tested: false, titles });
  const variance = list.find(entry => entry.id === 'i00000000001');
  assert.deepEqual(variance.longer, ['Covariance (协方差)']);

  const verdict = judge(
    { checklist: list },
    { text: 'Covariance measures joint variability.', claimed: ['i00000000001', 'i00000000002'] },
    { issues: [] },
    0,
  );
  assert.equal(verdict.pass, false);
  assert.deepEqual(verdict.missing.map(entry => entry.id), ['i00000000001']);
  assert.deepEqual(verdict.covered, ['i00000000002']);
});

test('Chinese-first bilingual longer name excludes shorter Chinese-first item in mentions and checklistOf', () => {
  assert.equal(mentions('协方差矩阵的性质', { name: '方差 (Variance)' }, ['协方差 (Covariance)']), false);
  assert.equal(mentions('Covariance matrix properties', { name: '方差 (Variance)' }, ['协方差 (Covariance)']), false);

  const inventory = {
    items: [
      invItem('i00000000001', '方差 (Variance)'),
      invItem('i00000000002', '协方差 (Covariance)'),
    ],
  };
  const [entry] = checklistOf(['i00000000001'], inventory, { level: 'standard', tested: false, titles });
  assert.deepEqual(entry.longer, ['协方差 (Covariance)']);
});

test('mixed bilingual and monolingual pairs exclude longer rivals in both directions', () => {
  assert.equal(mentions('协方差矩阵的性质', { name: '方差' }, ['协方差 (Covariance)']), false);
  assert.equal(mentions('Covariance measures joint variability.', { name: 'Variance (方差)' }, ['Covariance']), false);

  const zhInventory = {
    items: [
      invItem('i00000000001', '方差'),
      invItem('i00000000002', '协方差 (Covariance)'),
    ],
  };
  const [zhOnly] = checklistOf(['i00000000001'], zhInventory, { level: 'standard', tested: false, titles });
  assert.deepEqual(zhOnly.longer, ['协方差 (Covariance)']);

  const enInventory = {
    items: [
      invItem('i00000000003', 'Variance (方差)'),
      invItem('i00000000004', 'Covariance'),
    ],
  };
  const [bilingual] = checklistOf(['i00000000003'], enInventory, { level: 'standard', tested: false, titles });
  assert.deepEqual(bilingual.longer, ['Covariance']);
});

test('cross-leaf longer name excluded via checklistOf.longer even when absent from unit.checklist', () => {
  const inventory = {
    items: [
      invItem('i00000000001', 'Variance (方差)', 'concept', [place('s1', 0)]),
      invItem('i00000000002', 'Covariance (协方差)', 'concept', [place('s2', 0)]),
    ],
  };
  // Leaf A only contains Variance (方差); Covariance (协方差) lives in a different leaf.
  const leafAChecklist = checklistOf(['i00000000001'], inventory, { level: 'standard', tested: false, titles });
  assert.equal(leafAChecklist.length, 1);
  assert.deepEqual(leafAChecklist[0].longer, ['Covariance (协方差)']);

  const verdictEn = judge(
    { checklist: leafAChecklist },
    { text: 'Covariance measures how two variables move together.', claimed: ['i00000000001'] },
    { issues: [] },
    0,
  );
  assert.equal(verdictEn.pass, false);
  assert.deepEqual(verdictEn.missing.map(entry => entry.id), ['i00000000001']);

  const verdictZh = judge(
    { checklist: leafAChecklist },
    { text: '协方差衡量两个变量的联合变化。', claimed: ['i00000000001'] },
    { issues: [] },
    0,
  );
  assert.equal(verdictZh.pass, false);
  assert.deepEqual(verdictZh.missing.map(entry => entry.id), ['i00000000001']);
});

test('self-gloss safety: item own full bilingual name in known never strips itself', () => {
  assert.equal(mentions('Variance (方差) measures spread.', { name: 'Variance (方差)' }, ['Variance (方差)', 'Covariance (协方差)']), true);
  assert.equal(mentions('方差 (Variance) 衡量离散程度', { name: '方差 (Variance)' }, ['方差 (Variance)', '协方差 (Covariance)']), true);
  assert.equal(mentions('Variance (方差) measures spread.', { name: 'Variance' }, ['Variance (方差)']), true);
  assert.equal(mentions('方差 (Variance) 衡量离散程度', { name: 'Variance' }, ['方差 (Variance)']), true);

  const inventory = {
    items: [
      invItem('i00000000001', 'Variance (方差)'),
      invItem('i00000000002', 'Covariance (协方差)'),
    ],
  };
  const list = checklistOf(['i00000000001'], inventory, { level: 'standard', tested: false, titles });
  const verdict = judge(
    { checklist: list },
    { text: 'Variance (方差) measures spread.', claimed: ['i00000000001'] },
    { issues: [] },
    0,
  );
  assert.equal(verdict.pass, true);
  assert.deepEqual(verdict.covered, ['i00000000001']);
});

test('positive co-occurrence succeeds when both longer rival and target item appear', () => {
  assert.equal(
    mentions('Covariance relates two variables, whereas Variance measures one.', { name: 'Variance (方差)' }, ['Variance (方差)', 'Covariance (协方差)']),
    true,
  );
  assert.equal(
    mentions('协方差 (Covariance) 衡量联合变化，方差衡量单个变量的离散度', { name: '方差 (Variance)' }, ['方差 (Variance)', '协方差 (Covariance)']),
    true,
  );
});

test('hyphen, space, emphasis, and LaTeX variants of longer name are stripped accurately', () => {
  const rivals = ['Covariance (协方差)'];
  assert.equal(mentions('We compute co-variance between X and Y.', { name: 'Variance (方差)' }, rivals), false);
  assert.equal(mentions('We compute **Co-Variance** between X and Y.', { name: 'Variance (方差)' }, rivals), false);
  assert.equal(mentions('我们计算随机变量的协-方差。', { name: '方差' }, rivals), false);
  assert.equal(mentions('The formula uses $Co-Variance$ here.', { name: 'Variance (方差)' }, rivals), false);
  assert.equal(mentions('Covariance measures joint spread.', { name: 'Variance (方差)' }, ['Co-variance (协-方差)']), false);
  assert.equal(mentions('**Co-Variance** differs from Variance.', { name: 'Variance (方差)' }, rivals), true);
});

test('non-gluing safety: stripping a longer name never concatenates adjacent tokens into a false match', () => {
  assert.equal(mentions('varCovarianceiance', { name: 'Variance (方差)' }, ['Covariance (协方差)']), false);
  assert.equal(mentions('var Covariance iance', { name: 'Variance (方差)' }, ['Covariance (协方差)']), false);
  assert.equal(mentions('方协方差差', { name: '方差 (Variance)' }, ['协方差 (Covariance)']), false);
  assert.equal(mentions('方 协方差 差', { name: '方差 (Variance)' }, ['协方差 (Covariance)']), false);
  assert.equal(mentions('iTCP/IPp', { name: 'IP' }, ['TCP/IP']), false);
});

test('same-script parenthetical names and regex metacharacters remain accurate', () => {
  const inventory = {
    items: [
      invItem('i00000000001', 'Mean'),
      invItem('i00000000002', 'Mean (expected value)'),
      invItem('i00000000003', 'P(A|B)'),
      invItem('i00000000004', 'Bayes P(A|B)'),
      invItem('i00000000005', 'C++'),
      invItem('i00000000006', 'C++20'),
    ],
  };
  const [meanEntry] = checklistOf(['i00000000001'], inventory, { level: 'standard', tested: false, titles });
  assert.deepEqual(meanEntry.longer, ['Mean (expected value)']);
  assert.equal(mentions('Mean (expected value) is E[X].', { name: 'Mean' }, ['Mean', 'Mean (expected value)']), false);
  assert.equal(mentions('Mean (expected value) is one kind of Mean.', { name: 'Mean' }, ['Mean', 'Mean (expected value)']), true);

  assert.equal(mentions('We compute P(A) then P(B).', { name: 'P(A|B)' }, ['P(A|B)']), false);
  assert.equal(mentions('Bayes P(A|B) updates the belief.', { name: 'P(A|B)' }, ['P(A|B)', 'Bayes P(A|B)']), false);
  assert.equal(mentions('Conditional probability P(A|B) is defined.', { name: 'P(A|B)' }, ['P(A|B)', 'Bayes P(A|B)']), true);
  assert.equal(mentions('C++20 introduced concepts.', { name: 'C++' }, ['C++', 'C++20']), false);
  assert.equal(mentions('C++ supports templates.', { name: 'C++' }, ['C++', 'C++20']), true);
});

test('shared embedded gloss safety: sibling and shorter parent terms neither satisfy nor strip compound item', () => {
  const parent = 'TCP (传输控制协议)';
  const handshake = 'TCP (传输控制协议) 三次握手';
  const teardown = 'TCP (传输控制协议) 四次挥手';
  const inventory = {
    items: [
      invItem('i00000000000', parent),
      invItem('i00000000001', handshake),
      invItem('i00000000002', teardown),
    ],
  };
  const list = checklistOf(['i00000000000', 'i00000000001', 'i00000000002'], inventory, { level: 'standard', tested: false, titles });
  assert.deepEqual(list[0].longer, [handshake, teardown]);
  assert.equal(list[1].longer, undefined, 'shorter parent and sibling with shared embedded gloss are not longer rivals');
  assert.deepEqual(longerNames(handshake, [parent]), []);

  assert.equal(mentions('TCP (传输控制协议) 四次挥手用于关闭连接。', { name: handshake }, [parent, handshake, teardown]), false);
  assert.equal(mentions('传输控制协议提供可靠字节流服务。', { name: handshake }, [parent, handshake, teardown]), false);
  assert.equal(mentions('TCP (传输控制协议) 三次握手用于建立连接。', { name: handshake }, [parent, handshake, teardown]), true);
  assert.equal(mentions('TCP 三次握手建立连接，TCP (传输控制协议) 四次挥手关闭连接。', { name: handshake }, [parent, handshake, teardown]), true);
  assert.equal(mentions('TCP (传输控制协议) 三次握手用于建立连接。', { name: parent }, [parent, handshake, teardown]), false);

  const verdict = judge(
    { checklist: [list[1]] },
    { text: 'TCP (传输控制协议) 四次挥手关闭连接。', claimed: ['i00000000001'] },
    { issues: [] },
    0,
  );
  assert.equal(verdict.pass, false);
});

test('multi-gloss compounds and same-script qualifiers with trailing gloss compute forms and sameTerm accurately', () => {
  const server = '服务器 (Server)';
  const clientServer = '客户端 (Client) 与 服务器 (Server)';
  assert.deepEqual(longerNames(server, [clientServer]), [clientServer]);
  assert.equal(mentions('本节比较客户端 (Client) 与 服务器 (Server) 架构。', { name: server }, [server, clientServer]), false);
  assert.equal(mentions('本节比较客户端与服务器架构。', { name: server }, [server, clientServer]), false);
  assert.equal(mentions('服务器 (Server) 处理客户端请求。', { name: server }, [server, clientServer]), true);

  const mean = 'Mean (均值)';
  const expectedMean = 'Mean (expected value) (均值)';
  assert.deepEqual(longerNames(mean, [expectedMean]), [expectedMean]);
  assert.equal(mentions('Mean (expected value) equals the first moment.', { name: expectedMean }, [expectedMean]), true);
  assert.equal(mentions('Mean (expected value) equals the first moment.', { name: mean }, [mean, expectedMean]), false);
  assert.equal(mentions('Mean (expected value) (均值) equals the first moment.', { name: mean }, [mean, expectedMean]), false);
  assert.equal(mentions('Mean (均值) equals the average.', { name: mean }, [mean, expectedMean]), true);
  assert.equal(mentions('均值衡量中心趋势。', { name: mean }, [mean, expectedMean]), true);
});

test('longerOf deduplicates sameTerm variants, upgrades monolingual slots in place, caps at 10, and skips non-matching short-Latin substrings', () => {
  const duplicates = [
    invItem('i00000000001', 'Variance (方差)', 'concept'),
    invItem('i00000000002', 'Covariance (协方差)', 'concept'),
    invItem('i00000000003', 'Covariance (协方差)', 'formula'),
    invItem('i00000000004', 'Covariance（协方差）', 'step'),
    invItem('i00000000005', '协方差 (Covariance)', 'term'),
    invItem('i00000000006', 'Covariance', 'definition'),
    invItem('i00000000007', '协方差', 'definition'),
  ];
  const [deduped] = checklistOf(['i00000000001'], { items: duplicates }, { level: 'standard', tested: false, titles });
  assert.deepEqual(deduped.longer, ['Covariance (协方差)']);

  // A bilingual rival arriving after the 10-slot limit upgrades its monolingual slot in place instead of being dropped.
  const upgradedCandidates = [
    'Covariance',
    ...Array.from({ length: 9 }, (_, i) => `Sample Variance ${i + 1} (样本方差 ${i + 1})`),
    'Covariance (协方差)',
  ];
  const upgraded = longerNames('Variance (方差)', upgradedCandidates, 10);
  assert.equal(upgraded.length, 10);
  assert.equal(upgraded[0], 'Covariance (协方差)');
  assert.equal(mentions('协方差衡量两个变量的联合变化。', { name: 'Variance (方差)' }, upgraded), false);

  // A bilingual rival arriving after both monolingual halves merges both slots into one.
  assert.deepEqual(longerNames('Variance (方差)', ['Covariance', '协方差', 'Covariance (协方差)'], 10), ['Covariance (协方差)']);

  const many = [
    invItem('i00000000000', 'Variance (方差)'),
    ...Array.from({ length: 14 }, (_, i) => invItem(`i000000000${String(i + 1).padStart(2, '0')}`, `Sample Variance ${i + 1} (样本方差 ${i + 1})`)),
  ];
  const [capped] = checklistOf(['i00000000000'], { items: many }, { level: 'standard', tested: false, titles });
  assert.equal(capped.longer.length, 10);
  assert.equal(new Set(capped.longer).size, 10);

  // Non-whole-word superstrings containing "ip" must not fill the 10-slot cap and crowd out whole-word rivals.
  const ipNoise = [
    'Pipeline', 'Clipping', 'Flip-flop', 'Multiplexer', 'Script', 'Triplet',
    'Snippet', 'Principle', 'Multiple', 'Equipment', 'Encryption-zip', 'Tooltip',
  ].map((name, i) => invItem(`i100000000${String(i + 1).padStart(2, '0')}`, name));
  const ipInventory = {
    items: [
      invItem('i10000000000', 'IP'),
      ...ipNoise,
      invItem('i10000000090', 'IP address (IP地址)'),
      invItem('i10000000091', 'TCP/IP'),
    ],
  };
  const [ipEntry] = checklistOf(['i10000000000'], ipInventory, { level: 'standard', tested: false, titles });
  assert.deepEqual(ipEntry.longer, ['IP address (IP地址)', 'TCP/IP']);
});

test('SHORT_LATIN whole-word semantics stay intact with bilingual and compound longer rivals', () => {
  const rivals = ['IP', 'IP address (IP地址)', 'TCP/IP'];
  assert.equal(mentions('An IP address identifies a host.', { name: 'IP' }, rivals), false);
  assert.equal(mentions('An IP-address identifies a host.', { name: 'IP' }, rivals), false);
  assert.equal(mentions('每个主机都有唯一 IP地址。', { name: 'IP' }, rivals), false);
  assert.equal(mentions('每个主机都有唯一 IP 地址。', { name: 'IP' }, rivals), false);
  assert.equal(mentions('We study the TCP/IP model.', { name: 'IP' }, rivals), false);
  assert.equal(mentions('ZIP files compress data.', { name: 'IP' }, rivals), false);
  assert.equal(mentions('IP routes packets across networks.', { name: 'IP' }, rivals), true);
  assert.equal(mentions('TCP/IP relies on IP for packet delivery.', { name: 'IP' }, rivals), true);
});
