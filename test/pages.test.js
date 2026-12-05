/**
 * 投影与页面生成。
 *
 * 这一层的规则大多来自 CLAUDE.md 里几条硬性推论，违反了不会报错、只会让站点
 * 悄悄说出不实的话——所以每条都单独守着。
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { generate, resolveSiteTitle } from '../src/generate.js';

test('空白昵称继续回退；unknown 只在 UID 字段里是哨兵', () => {
  assert.equal(resolveSiteTitle({ account: { nickname: '  ', displayName: '展示名' } }), '展示名的豆瓣存档');
  assert.equal(resolveSiteTitle({ account: { nickname: 'unknown', user_id: '123' } }), 'unknown的豆瓣存档');
  assert.equal(resolveSiteTitle({ account: { user_id: ' unknown ' } }), '我的豆瓣存档');
});

test('多账号建站在写文件前拒绝；显式站名也不能绕过', () => {
  const out = mkdtempSync(join(tmpdir(), 'doubak-mixed-title-'));
  const canonical = { marks: [mark(), mark({ account: { user_id: '999', nickname: '别人' } })] };
  for (const siteTitle of [null, '自定义站名']) {
    assert.throws(() => generate({ canonical, outDir: out, siteTitle }), /82160871.*999|999.*82160871/);
    assert.deepEqual(readdirSync(out), [], '预检失败不能留下半份站点');
  }
});

test('标题中的美元替换符、引号、反斜杠与换行原样写进 TOML', () => {
  const out = mkdtempSync(join(tmpdir(), 'doubak-literal-title-'));
  const title = 'A $& $` $\' $$ "引号" \\ 路径\n换行';
  generate({ canonical: {}, outDir: out, themeDir: THEME_DIR, siteTitle: title });
  const toml = readFileSync(join(out, 'hugo.toml'), 'utf-8');
  const line = toml.split('\n').filter((s) => s.startsWith('title = '));
  assert.equal(line.length, 1);
  assert.equal(JSON.parse(line[0].slice('title = '.length)), title);
});

test('配置已经是相同站名时不重复加键，也不覆盖表内的 title', () => {
  const theme = mkdtempSync(join(tmpdir(), 'doubak-title-theme-'));
  const out = mkdtempSync(join(tmpdir(), 'doubak-title-out-'));
  writeFileSync(join(theme, 'hugo.toml'), 'title = "已有标题"\n[params]\ntitle = "小节标题"\n');
  generate({ canonical: {}, outDir: out, themeDir: theme, siteTitle: '已有标题' });
  const toml = readFileSync(join(out, 'hugo.toml'), 'utf-8');
  assert.equal(toml, 'title = "已有标题"\n[params]\ntitle = "小节标题"\n');
});

test('只有广播、长文、豆列、相册或小组记录时仍能取到档案作者', () => {
  for (const type of ['marks', 'broadcasts', 'longform', 'doulists', 'albums', 'group_topics', 'group_joins']) {
    assert.equal(resolveSiteTitle({ [type]: [{ account: { user_id: '123', nickname: '档案作者' } }] }),
      '档案作者的豆瓣存档', type);
  }
  assert.equal(resolveSiteTitle({ marks: [{ account: { user_id: '123' }, owner: { nickname: '第三方' } }] }),
    '123的豆瓣存档', '不能把内容里的第三方作者当作档案主人');
});

/** 骨架目录。有几条判据要把生成器与主题里的同一份约定钉在一起。 */
const THEME_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'theme', 'hugo');

import { project, groupMarks } from '../src/projection.js';
import {
  markPage, longformPage, doulistPage, albumPage, groupTopicPage, groupJoinsPage, markPath, longformPath, verb,
  broadcastMonthPage, broadcastMonthPath, monthOf, plainText, UNDATED,
  broadcastFilterPath, broadcastFilterPage,
  markFilterPath, markFilterPage, mdTitleAttr, coverStripItem, SOURCE_LINK_TITLE, REPLY_SNAPSHOT_LINK_TITLE,
} from '../src/markdown.js';

/** 造一条 canonical 标记。 */
const mark = (over = {}) => ({
  canonical_version: 'canonical/1.0',
  identity_layer: 'upstream_id',
  upstream_id: '4891953008',
  account: { user_id: '82160871', username: 'x' },
  medium: 'movie',
  subject: { id: '36838707', url: 'https://movie.douban.com/subject/36838707/', upstream_deleted: false },
  revisions: [rev({ status: 'wish', comment: '想看的时候写的' }, '2026-08-01T00:00:00+08:00')],
  ...over,
});

const rev = (fields, at) => ({
  parser_version: 'p/1',
  first_observed_at: at,
  last_observed_at: at,
  fields: {
    status: 'done', marked_at: { raw: '2026-08-01', iso: '2026-08-01T00:00:00+08:00', precision: 'day' },
    rating: null, comment: null, tags: null, ...fields,
  },
  digests: {},
  observations: [{ bundle_id: 'b', capture_ids: ['b#1'], observed_at: at, absence_authority: 'none' }],
});

const subject = (over = {}) => ({
  canonical_version: 'canonical/1.0',
  medium: 'movie',
  id: '36838707',
  upstream_deleted: false,
  revisions: [{
    parser_version: 'p/1',
    first_observed_at: '2026-08-01T00:00:00+08:00',
    last_observed_at: '2026-08-01T00:00:00+08:00',
    fields: { title: '某部电影', cover_url: 'https://img1.doubanio.com/x.jpg', raw_meta: '2024 / 导演' },
    digests: {},
    observations: [],
  }],
  ...over,
});

describe('投影取「我们最后一次看到的样子」', () => {
  test('多条修订取最后一条', () => {
    const m = mark({
      revisions: [
        rev({ status: 'wish', comment: '旧的' }, '2026-08-01T00:00:00+08:00'),
        rev({ status: 'done', comment: '新的', rating: 4 }, '2026-08-04T00:00:00+08:00'),
      ],
    });
    const [p] = project({ marks: [m], subjects: [subject()] }).marks;
    assert.equal(p.status, 'done');
    assert.equal(p.comment, '新的');
    assert.equal(p.rating, 4);
    // **留一条通往 canonical 的线索。** 投影是有损的，把历史整个抹掉会让它
    // 显得像是全部真相。
    assert.equal(p.revisionCount, 2);
  });

  test('**上游被删时作品名保持 null，不拿占位符顶替**', () => {
    // 页面上那句「未知电影」是豆瓣的占位符。填进去它会一路传到页面标题、
    // 外部检索、导出文件里。
    const m = mark({ subject: { id: '1', url: null, upstream_deleted: true } });
    const s = subject({ id: '1', upstream_deleted: true, revisions: [{
      parser_version: 'p/1', first_observed_at: 'x', last_observed_at: 'x',
      fields: { title: null, cover_url: null, raw_meta: null }, digests: {}, observations: [],
    }] });
    const [p] = project({ marks: [m], subjects: [s] }).marks;
    assert.equal(p.title, null);
    assert.equal(p.upstreamDeleted, true);
  });
});

describe('页面', () => {
  test('动词跟着媒介走 —— 「看过一本书」是错的', () => {
    assert.equal(verb('book', 'done'), '读过');
    assert.equal(verb('music', 'done'), '听过');
    assert.equal(verb('game', 'doing'), '在玩');
  });

  test('短评进正文，缺少短评时不编造占位文本', () => {
    // 不编一句「暂无短评」：那会让「没写」和「写了但抓不到」在页面上长得一样。
    const [p] = project({ marks: [mark()], subjects: [subject()] }).marks;
    assert.match(markPage(p), /想看的时候写的/);

    const [q] = project({
      marks: [mark({ revisions: [rev({ comment: null }, 'x')] })], subjects: [subject()],
    }).marks;
    const text = markPage(q);
    assert.ok(!/暂无短评|无短评/.test(text), '不编造短评占位文本');
    assert.ok(!text.includes('## 说过什么'));
  });

  test('**元信息原样带过去，不在这一层拆**', () => {
    // 实测电影 2090 条里出现过 43 种段数，按位置拆多数行都错；按内容猜属于
    // enricher（它的产出带 source 与置信度、可以重跑）。
    const [p] = project({ marks: [mark()], subjects: [subject()] }).marks;
    assert.match(markPage(p), /douban_meta: "2024 \/ 导演"/);
  });

  test('**封面接不回本地就不写，绝不回退到 doubanio 的 URL**', () => {
    // 这一条原来断言的正好相反——没有本地封面时保留 doubanio 的 URL。而它下面
    // 紧挨着的那条测试的注释里写的是：「原样带过去的话，页面上会留一个指向
    // doubanio 的 URL——让一份号称离线可看的备份，为了一张本来就不存在的图去
    // 联网」。**两条相邻的测试，结论正好相反**，而错的是上面这条。
    //
    // 它一直没出事，只因为扩展抓的档案里封面字节总是在。接进 2022–2024 那批
    // 老档案之后就出事了：老工具一张图都没存，于是 5 个只在老档案里的作品把
    // doubanio 的地址印到了 15 个页面上（上一版是 0 个），而那些页面的页脚
    // 同时写着「这个页面也不发一个外部请求」。
    const [p] = project({ marks: [mark()], subjects: [subject()] }).marks;
    assert.match(markPage(p, { coverPath: '/covers/x.jpg' }), /douban_cover: "\/covers\/x\.jpg"/);
    assert.match(markPage(p), /^douban_cover: null$/m);
  });

  test('**生成产物中严禁包含任何 doubanio 图片地址**', () => {
    // 上面那条按字段查，这条按产物查——`markPage` 修好了，别的页面类型还可能
    // 从别处漏出去。判据是那句印在每一页页脚上的话：「这个页面也不发一个外部请求」。
    //
    // 广播附图不在此列，那是**另一个刻意的取舍**（见 broadcastBlock 里的注释：
    // 用户自己传的图，留一个 URL 至少说明「这儿本来有图」）——所以这里只查封面
    // 与列表页，并且把那个例外显式写出来，而不是让它悄悄混进来。
    const [p] = project({ marks: [mark()], subjects: [subject()] }).marks;
    for (const page of [markPage(p), markPage(p, { coverPath: null })]) {
      assert.doesNotMatch(page, /doubanio\.com/, '封面漏了一个远程地址出去');
    }
  });

  test('**豆瓣的「暂无封面」占位图当成没有封面**', () => {
    // 与上面那条「作品名保持 null」是同一条规则：占位符不是内容。原样带过去的话，
    // 页面上会留一个指向 doubanio 的 URL——让一份号称离线可看的备份，
    // 为了一张本来就不存在的图去联网。
    const s = subject({ revisions: [{
      parser_version: 'p/1', first_observed_at: 'x', last_observed_at: 'x',
      fields: {
        title: null, raw_meta: null,
        cover_url: 'https://img1.doubanio.com/cuphead/ilmen-static/pics/subject/game_normal.png',
      },
      digests: {}, observations: [],
    }] });
    const [p] = project({ marks: [mark()], subjects: [s] }).marks;
    assert.equal(p.coverUrl, null);
    assert.match(markPage(p), /^douban_cover: null$/m);
  });

  test('**又名要写进 front matter** —— 页面上得看得见', () => {
    // 从「重返沉默之丘」搜进来的人看到的标题是《重返寂静岭》，
    // 页面上不写又名的话，他会以为搜错了。
    const s = subject({ revisions: [{
      parser_version: 'p/1', first_observed_at: 'x', last_observed_at: 'x',
      fields: { title: '重返寂静岭', cover_url: null, raw_meta: null,
        aliases: ['重返沉默之丘(台)', '寂静岭2真人版'] },
      digests: {}, observations: [],
    }] });
    const [p] = project({ marks: [mark()], subjects: [s] }).marks;
    assert.deepEqual(p.aliases, ['重返沉默之丘(台)', '寂静岭2真人版']);
    assert.match(markPage(p), /douban_aliases:/);
  });

  test('文件名用 id 不用标题', () => {
    // 标题会变、可能是 null、还可能撞名。id 稳定，固定链接才不会在重新生成之后变。
    const [p] = project({ marks: [mark()], subjects: [subject()] }).marks;
    assert.equal(markPath(p), 'movie/36838707.md');
  });

  test('长文：正文里的图换成本地路径，没导出的保持原样', () => {
    const lf = {
      kind: 'note', upstream_id: '1', url: null,
      revisions: [{
        parser_version: 'p/1', first_observed_at: 'x', last_observed_at: 'x',
        fields: {
          title: '标题', body: '看这张 https://img1.doubanio.com/a.jpg 还有 https://img2.doubanio.com/b.jpg',
          published_at: null,
        },
        digests: {}, observations: [],
      }],
    };
    const [p] = project({ longform: [lf] }).longform;
    const text = longformPage(p, { images: { 'https://img1.doubanio.com/a.jpg': '/uploads/a.jpg' } });
    assert.match(text, /\/uploads\/a\.jpg/);
    // 留一个指向 doubanio 的 URL，总比悄悄删掉一张图好——前者至少说明「这儿本来有图」。
    assert.match(text, /img2\.doubanio\.com\/b\.jpg/);
    assert.equal(longformPath(p), 'note/1.md');
  });
});

describe('「什么时候 → 说了什么」', () => {
  const withBc = (fields, over = {}) => bc({ target_id: '36838707', ...fields }, over);

  test('**广播保住了标记页上早就没有的那句话**', () => {
    // 这是整个项目要买的东西：标记页上只剩最新那条短评，改一次覆盖一次；
    // 而广播发布即冻结，所以它替我们记住了当初说的话，还带秒级时间戳。
    const p = project({
      marks: [mark({ revisions: [rev({ status: 'done', comment: '看过之后的话' }, 'x')] })],
      subjects: [subject()],
      broadcasts: [withBc({
        text: '想看时说的话', status: 'wish',
        posted_at: { raw: '2026-07-18 12:44:56', iso: '2026-07-18T12:44:56+08:00', precision: 'second' },
      })],
    });
    const [pm] = p.marks;
    assert.equal(pm.timeline.length, 2);
    const text = markPage(pm);
    assert.match(text, /## 说过什么/);
    assert.match(text, /想看时说的话/);
    assert.match(text, /2026-07-18 12:44:56/, '广播的秒级时间要留住');
  });

  test('**每一条都标出处** —— 两个来源的性质不一样', () => {
    // 广播是冻结的（那一刻就是这样），标记是可变的（我们某次抓取时看到的样子）。
    const p = project({
      marks: [mark({ revisions: [rev({ comment: '现在这句' }, 'x')] })],
      subjects: [subject()],
      broadcasts: [withBc({ text: '当初那句', action: '想看', status: 'wish' })],
    });
    const text = markPage(p.marks[0]);
    assert.match(text, /\*广播 · 想看\*/);
    assert.match(text, /\*原页短评 · /);

    // 没有动作的广播（纯发言）不该留一个悬着的「·」。
    const bare = project({
      marks: [mark({ revisions: [rev({ comment: '现在这句' }, 'x')] })],
      subjects: [subject()],
      broadcasts: [withBc({ text: '当初那句' })],
    });
    assert.match(markPage(bare.marks[0]), /\*广播\*/);
  });

  test('**不下「改过」的判断**', () => {
    // 实测 342 条与当前短评不同的发言里，305 条是状态推进（想看时说一句，
    // 看过之后又说一句），只有 15 条是同一状态下说了别的。呈现成「检测到编辑」
    // 的话 89% 都是冤枉的——那就是档案在说假话。
    const p = project({
      marks: [mark({ revisions: [rev({ comment: 'a' }, 'x')] })],
      subjects: [subject()],
      broadcasts: [withBc({ text: 'b' })],
    });
    const text = markPage(p.marks[0]);
    assert.ok(!/改过|编辑过|修改/.test(text), '不该断言用户改过');
  });

  test('同日同文同评分的广播与原页短评合并展示，保留两份证据', () => {
    // 标记只到天，canonical 会把它补成 T00:00:00；广播到秒。单纯按早晚挑的话，
    // 补出来的 00:00:00 永远排在同一天的广播前面，于是留下补零的、丢掉真的——
    // 而 partial_date.precision 存在的全部意义就是防这件事。实测踩到过。
    const p = project({
      marks: [mark({ revisions: [rev({
        status: 'wish', comment: '同一句',
        marked_at: { raw: '2026-07-18', iso: '2026-07-18T00:00:00+08:00', precision: 'day' },
      }, 'x')] })],
      subjects: [subject()],
      broadcasts: [withBc({
        text: '同一句', status: 'wish',
        posted_at: { raw: '2026-07-18 12:44:56', iso: '2026-07-18T12:44:56+08:00', precision: 'second' },
      })],
    });
    const rows = p.marks[0].timeline.filter((r) => r.text === '同一句');
    assert.equal(rows.length, 2);
    assert.equal(rows.find((r) => r.source === 'broadcast').atRaw, '2026-07-18 12:44:56');
    assert.equal(rows.find((r) => r.source === 'mark').atRaw, '2026-07-18');
    const before = JSON.stringify(p.marks[0].timeline);
    const text = markPage(p.marks[0]).split('## 说过什么')[1];
    assert.equal(text.match(/同一句/g)?.length, 1);
    assert.match(text, /广播 & 原页短评 · 想看/);
    assert.match(text, /### 2026-07-18 12:44:56/);
    assert.ok(!text.includes('首次观察'));
    assert.equal(JSON.stringify(p.marks[0].timeline), before, '展示合并不能改投影证据');
  });

  test('**同一句话去重时留最早的那条**', () => {
    // 实测「吹爆京阿尼」有两条：2018 的原帖，和 2025 用户转发自己那条旧广播。
    // 转发不是「又说了一遍」，是把旧的再推一次——这句话真正被说出口的时间是
    // 2018 年，那才是档案该记住的。
    const p = project({
      marks: [mark({ revisions: [rev({ comment: '别的' }, 'x')] })],
      subjects: [subject()],
      broadcasts: [
        withBc({ text: '同一句', posted_at: { raw: '2018-08-18 19:13:23', iso: '2018-08-18T19:13:23+08:00', precision: 'second' } }, { upstream_id: '1' }),
        withBc({ text: '同一句', posted_at: { raw: '2025-10-26 13:18:31', iso: '2025-10-26T13:18:31+08:00', precision: 'second' } }, { upstream_id: '2' }),
      ],
    });
    const said = p.marks[0].timeline.filter((r) => r.text === '同一句');
    assert.equal(said.length, 1, '同一句话只该列一次');
    assert.equal(said[0].atRaw, '2018-08-18 19:13:23', '留下的应当是最早那条');
  });

  test('同日广播正文或评分不同不去重，也不覆盖原页版本', () => {
    const p = project({
      marks: [mark({ revisions: [rev({ comment: '原页版本' }, '2026-08-02T00:00:00+08:00')] })],
      broadcasts: [
        ['广播一', 4], ['广播二', 4], ['广播二', 5],
      ].map(([text, rating], i) => withBc({ text, rating, status: 'done',
        posted_at: { raw: `2026-08-01 12:00:0${i}`, iso: `2026-08-01T12:00:0${i}+08:00`, precision: 'second' },
      }, { upstream_id: String(i) })),
    });
    const rows = p.marks[0].timeline;
    assert.equal(rows.length, 4);
    assert.deepEqual(rows.filter((r) => r.source === 'broadcast').map((r) => [r.text, r.rating]),
      [['广播二', 5], ['广播二', 4], ['广播一', 4]]);
    assert.equal(rows.find((r) => r.source === 'mark').text, '原页版本');
  });

  test('原页短评与无正文的同步广播也各自保留', () => {
    // 两个来源是独立证据；原页短评可能是后来才加上的。
    const p = project({
      marks: [mark({ revisions: [rev({
        status: 'done', comment: '看完的感想',
        marked_at: { raw: '2026-07-19', iso: '2026-07-19T00:00:00+08:00', precision: 'day' },
      }, 'x')] })],
      subjects: [subject()],
      broadcasts: [withBc({
        text: null, status: 'done', action: '看过',
        posted_at: { raw: '2026-07-19 19:18:39', iso: '2026-07-19T19:18:39+08:00', precision: 'second' },
      })],
    });
    const tl = p.marks[0].timeline;
    assert.equal(tl.length, 2);
    assert.equal(tl.find((r) => r.source === 'broadcast').text, null);
    const onPage = tl.find((r) => r.source === 'mark');
    assert.equal(onPage.atRaw, '2026-07-19');
    assert.equal(onPage.text, '看完的感想');
  });

  test('双方正文均为空且同日同状态同评分时，只展示一条双来源记录', () => {
    const p = project({
      marks: [mark({ revisions: [rev({ status: 'done', rating: 4, comment: null }, '2026-08-02T00:00:00+08:00')] })],
      broadcasts: [withBc({ status: 'done', rating: 4, text: null, action: '看过',
        posted_at: { raw: '2026-08-01 12:00:00', iso: '2026-08-01T12:00:00+08:00', precision: 'second' },
      })],
    });
    const text = markPage(p.marks[0]).split('## 说过什么')[1];
    assert.equal(text.match(/### /g)?.length, 1);
    assert.match(text, /广播 & 原页短评 · 看过 · ★★★★☆/);
    assert.equal(p.marks[0].timeline.length, 2);
  });

  test('广播与原页短评分别标注来源，不拼接时间与正文', () => {
    // 原页短评可能后来才加入，不能附在原本没有正文的广播下。
    const p = project({
      marks: [mark({ revisions: [rev({
        status: 'done', comment: '看完的感想',
        marked_at: { raw: '2026-07-19', iso: '2026-07-19T00:00:00+08:00', precision: 'day' },
      }, 'x')] })],
      subjects: [subject()],
      broadcasts: [withBc({ text: null, status: 'done', action: '看过',
        posted_at: { raw: '2026-07-19 19:18:39', iso: '2026-07-19T19:18:39+08:00', precision: 'second' } })],
    });
    const text = markPage(p.marks[0]);
    assert.match(text, /广播 · 看过/);
    assert.match(text, /原页短评 · 看过/);
    assert.ok(!text.includes('时间来自广播'));
  });

  test('**没有短评的状态也进时间线** —— 那是「什么时候标的」的答案', () => {
    // 实测 1721 个作品页此前一点历史都没有，而广播里记着它们的全过程。
    const p = project({
      marks: [mark({ revisions: [rev({ status: 'done', comment: null }, 'x')] })],
      subjects: [subject()],
      broadcasts: [
        withBc({ text: null, status: 'wish', action: '想看',
          posted_at: { raw: '2023-03-24 21:06:37', iso: '2023-03-24T21:06:37+08:00', precision: 'second' } }, { upstream_id: '1' }),
        withBc({ text: null, status: 'doing', action: '在看',
          posted_at: { raw: '2023-03-31 21:43:38', iso: '2023-03-31T21:43:38+08:00', precision: 'second' } }, { upstream_id: '2' }),
      ],
    });
    const st = p.marks[0].timeline.map((r) => r.status);
    assert.ok(st.includes('wish') && st.includes('doing'), '想看与在看都该在');
    const text = markPage(p.marks[0]);
    assert.match(text, /2023-03-24 21:06:37/);
    // 没有短评就只有那一行，**不编一句「无短评」**。
    assert.ok(!/无短评|暂无/.test(text));
  });

  test('**作品 id 撞车时不接** —— 接错了是档案在说假话', () => {
    const two = [
      mark({ medium: 'movie', subject: { id: '999', url: null, upstream_deleted: false } }),
      mark({ medium: 'game', subject: { id: '999', url: null, upstream_deleted: false } }),
    ];
    const p = project({
      marks: two, subjects: [subject({ id: '999' })],
      broadcasts: [withBc({ target_id: '999', text: '这句话属于谁？' })],
    });
    for (const pm of p.marks) {
      assert.ok(!pm.timeline.some((r) => r.source === 'broadcast'), 'id 撞车时不该接广播');
    }
  });

  test('同日编辑以日期加版本编号展示，保留清空、恢复和改分', () => {
    const marked_at = { raw: '2026-07-19', iso: '2026-07-19T00:00:00+08:00', precision: 'day' };
    const versions = [
      { comment: '第一版', rating: 4 },
      { comment: '第二版', rating: 4 },
      { comment: null, rating: 4 },
      { comment: '第一版', rating: 5 },
      { comment: '第一版', rating: null },
    ];
    const p = project({ marks: [mark({ revisions: versions.map((f, i) =>
      rev({ status: 'doing', marked_at, ...f }, `2026-08-0${i + 1}T00:00:00+08:00`)) })] });
    assert.deepEqual(p.marks[0].timeline.map((r) => [r.text, r.rating]),
      versions.toReversed().map((f) => [f.comment, f.rating]));
    const text = markPage(p.marks[0]).split('## 说过什么')[1];
    assert.deepEqual([...text.matchAll(/### 2026-07-19 · 版本 (\d+)/g)].map((m) => Number(m[1])), [5, 4, 3, 2, 1]);
    assert.equal(text.match(/原页短评 · 在看/g)?.length, 5);
    assert.ok(!/首次观察|编辑时间|2026-08-0[1-5]/.test(text));
  });

  test('删后重标即使正文相同，也在各自的原页日期保留记录', () => {
    const marks = ['2018-01-03', '2026-09-04'].map((date, i) => mark({
      upstream_id: String(i),
      revisions: [rev({ status: 'done', comment: '仍然喜欢', rating: 5,
        marked_at: { raw: date, iso: `${date}T00:00:00+08:00`, precision: 'day' },
      }, `${date}T12:00:00+08:00`)],
    }));
    for (const input of [marks, marks.toReversed()]) {
      const p = project({ marks: input });
      assert.equal(p.marks.length, 1);
      assert.deepEqual(p.marks[0].timeline.map((r) => r.atRaw), ['2026-09-04', '2018-01-03']);
      const text = markPage(p.marks[0]).split('## 说过什么')[1];
      assert.equal(text.match(/仍然喜欢/g)?.length, 2);
      assert.ok(text.indexOf('### 2026-09-04') < text.indexOf('### 2018-01-03'));
    }
  });

  test('原页日期缺失时标注日期不详，不将观察日期冒充原页日期', () => {
    const p = project({ marks: [mark({ revisions: [
      rev({ status: 'done', comment: '旧短评', marked_at: null }, '2026-08-01T00:00:00+08:00'),
      rev({ status: 'done', comment: '新短评', marked_at: null }, '2026-08-02T00:00:00+08:00'),
    ] })] });
    const text = markPage(p.marks[0]).split('## 说过什么')[1];
    assert.match(text, /### 日期不详 · 版本 2/);
    assert.match(text, /### 日期不详 · 版本 1/);
    assert.ok(!/首次观察|2026-08/.test(text));
  });

  test('同文广播只与最早匹配版本合并，A → B → A 的三个版本都能读到', () => {
    const marked_at = { raw: '2026-07-19', iso: '2026-07-19T00:00:00+08:00', precision: 'day' };
    const p = project({
      marks: [mark({ revisions: ['旧文字', '中间版', '旧文字'].map((comment, i) =>
        rev({ status: 'done', rating: 4, comment, marked_at }, `2026-08-0${i + 1}T00:00:00+08:00`)) })],
      broadcasts: [withBc({ status: 'done', rating: 4, text: '旧文字', action: '看过',
        posted_at: { raw: '2026-07-19 12:00:00', iso: '2026-07-19T12:00:00+08:00', precision: 'second' },
      })],
    });
    const text = markPage(p.marks[0]).split('## 说过什么')[1];
    assert.deepEqual([...text.matchAll(/### 2026-07-19 · 版本 (\d+)/g)].map((m) => Number(m[1])), [3, 2, 1]);
    assert.equal(text.match(/旧文字/g)?.length, 2);
    assert.equal(text.match(/中间版/g)?.length, 1);
    assert.match(text.split('### 2026-07-19 · 版本 1')[1], /广播（2026-07-19 12:00:00） & 原页短评/);
    assert.ok(!text.split('### 2026-07-19 · 版本 2')[0].includes('广播'));
    assert.equal(p.marks[0].timeline.length, 4);
  });

  test('正文相同但日期、状态、评分、截断或日期精度不同，不能嫁接来源', () => {
    const marked_at = { raw: '2026-07-19', iso: '2026-07-19T00:00:00+08:00', precision: 'day' };
    const original = { status: 'done', rating: 5, comment: '同一句', marked_at };
    const broadcast = { status: 'done', rating: 5, text: '同一句', action: '看过',
      posted_at: { raw: '2026-07-19 12:00:00', iso: '2026-07-19T12:00:00+08:00', precision: 'second' } };
    const cases = [
      [{ rating: null }, {}],
      [{}, { rating: null }],
      [{}, { rating: 4 }],
      [{}, { status: 'wish' }],
      [{}, { posted_at: { ...broadcast.posted_at, iso: '2026-07-20T12:00:00+08:00', raw: '2026-07-20 12:00:00' } }],
      [{ marked_at: null }, {}],
      [{ marked_at: { ...marked_at, precision: 'month', raw: '2026-07' } }, {}],
      [{}, { text_truncated: true }],
      [{ comment: '同一句 ' }, {}],
    ];
    for (const [markFields, broadcastFields] of cases) {
      const p = project({
        marks: [mark({ revisions: [rev({ ...original, ...markFields }, '2026-08-01T00:00:00+08:00')] })],
        broadcasts: [withBc({ ...broadcast, ...broadcastFields })],
      });
      const text = markPage(p.marks[0]).split('## 说过什么')[1];
      assert.equal(text.match(/### /g)?.length, 2, JSON.stringify([markFields, broadcastFields]));
      assert.ok(!text.includes('& 原页短评'));
    }
  });

  test('单版本且无广播恢复旧布局，不在底部重复短评（sola）', () => {
    const p = project({ marks: [mark({ revisions: [rev({
      status: 'done', rating: 4, comment: '不错~',
      marked_at: { raw: '2014-01-26', iso: '2014-01-26T00:00:00+08:00', precision: 'day' },
    }, '2022-12-26T10:45:00+08:00')] })], subjects: [subject()] });
    assert.equal(p.marks[0].timeline.length, 1, '投影仍保留这份证据');
    const text = markPage(p.marks[0]);
    assert.ok(!text.includes('## 说过什么'));
    assert.equal(text.split(plainText('不错~')).length - 1, 1);
    assert.ok(!text.includes('首次观察'));
  });

  test('旧投影没有 timeline 字段或为空时，页首短评仍完整可读', () => {
    const [m] = project({ marks: [mark({ revisions: [rev({ comment: '页首短评' }, '2026-08-01')] })] }).marks;
    for (const timeline of [undefined, []]) {
      const text = markPage({ ...m, timeline });
      assert.match(text, /页首短评/);
      assert.ok(!text.includes('## 说过什么'));
    }
  });

  test('日期显示可回退到 ISO 或原始文本，但缺少可比较日期时不合并来源', () => {
    const marks = [mark({ revisions: [rev({
      status: 'done', comment: '同一句', rating: 4,
      marked_at: { raw: null, iso: '2026-07-19T00:00:00+08:00', precision: 'day' },
    }, '2026-08-01T00:00:00+08:00')] })];
    for (const [posted_at, heading] of [
      [null, '日期不详'],
      [{ raw: '2026-07-19', iso: null, precision: 'day' }, '2026-07-19'],
    ]) {
      const p = project({ marks, broadcasts: [withBc({
        status: 'done', text: '同一句', rating: 4, posted_at,
      })] });
      const text = markPage(p.marks[0]).split('## 说过什么')[1];
      assert.ok(text.includes(`### ${heading}`));
      assert.match(text, /### 2026-07-19/);
      assert.equal(text.match(/同一句/g)?.length, 2);
      assert.ok(!text.includes('& 原页短评'));
      assert.ok(!text.includes('2026-08-01'));
    }
  });
});

describe('分组', () => {
  test('按媒介与状态分，组内按标记时间倒序', () => {
    const marks = [
      { medium: 'movie', status: 'done', markedAt: '2026-01-01' },
      { medium: 'movie', status: 'done', markedAt: '2026-08-01' },
      { medium: 'book', status: 'wish', markedAt: null },
    ];
    const g = groupMarks(marks);
    assert.deepEqual(g.get('movie').get('done').map((m) => m.markedAt), ['2026-08-01', '2026-01-01']);
    assert.equal(g.get('book').get('wish').length, 1);
  });

  test('**没有时间的排最后，不当成 1970 年排最前**', () => {
    const g = groupMarks([
      { medium: 'movie', status: 'done', markedAt: null },
      { medium: 'movie', status: 'done', markedAt: '2020-01-01' },
    ]);
    assert.deepEqual(g.get('movie').get('done').map((m) => m.markedAt), ['2020-01-01', null]);
  });
});

describe('按状态筛选', () => {
  /** 每种状态各来一条，外加一条别的媒介。 */
  const mixed = () => ({
    marks: [
      mark({ upstream_id: '1', subject: { id: '1', url: 'https://movie.douban.com/subject/1/', upstream_deleted: false }, revisions: [rev({ status: 'done' }, '2026-08-01T00:00:00+08:00')] }),
      mark({ upstream_id: '2', subject: { id: '2', url: 'https://movie.douban.com/subject/2/', upstream_deleted: false }, revisions: [rev({ status: 'done' }, '2026-08-02T00:00:00+08:00')] }),
      mark({ upstream_id: '3', subject: { id: '3', url: 'https://movie.douban.com/subject/3/', upstream_deleted: false }, revisions: [rev({ status: 'wish' }, '2026-08-03T00:00:00+08:00')] }),
      mark({ upstream_id: '4', medium: 'book', subject: { id: '4', url: 'https://book.douban.com/subject/4/', upstream_deleted: false }, revisions: [rev({ status: 'done' }, '2026-08-04T00:00:00+08:00')] }),
    ],
    subjects: [], longform: [], broadcasts: [],
  });

  test('路径挂在媒介底下 —— 顶层小节表不该多出十几项', () => {
    // 写成 `movie-done/` 的话，首页那一行「浏览」会从 8 项涨到 20 多项，
    // 而那一行读的是顶层小节。
    assert.equal(markFilterPath('movie', 'done'), 'movie/done/_index.md');
    assert.equal(markFilterPath('book', 'wish'), 'book/wish/_index.md');
  });

  test('动词跟着媒介走 —— 「看过一本书」是错的说法', () => {
    assert.match(markFilterPage('book', 'done', 45), /douban_verb: "读过"/);
    assert.match(markFilterPage('movie', 'done', 45), /douban_verb: "看过"/);
    assert.match(markFilterPage('game', 'wish', 3), /douban_verb: "想玩"/);
  });

  test('条数写进 front matter —— **它是生成时数出来的，不是当前这一页里数的**', () => {
    // 主题拿这个数画筛选片。若改成在模板里数当前页，「看过 1336」会随翻页变成
    // 「看过 48」——一个会变的计数比没有计数更糟：它看起来是个事实。
    assert.match(markFilterPage('movie', 'done', 1336), /douban_count: 1336/);
  });

  test('**只给真有条目的状态出页** —— 空的「在读 0」看起来像页面坏了', () => {
    const out = mkdtempSync(join(tmpdir(), 'doubak-filter-'));
    generate({ canonical: mixed(), outDir: out });
    const all = readdirSync(join(out, 'content'), { recursive: true }).map(String);
    assert.ok(all.includes(join('movie', 'done', '_index.md')));
    assert.ok(all.includes(join('movie', 'wish', '_index.md')));
    assert.ok(all.includes(join('book', 'done', '_index.md')));
    // movie 里没有 doing，book 里没有 wish —— 都不该凭空出现
    assert.ok(!all.includes(join('movie', 'doing', '_index.md')), '没有「在看」就不该有那一页');
    assert.ok(!all.includes(join('book', 'wish', '_index.md')), '没有「想读」就不该有那一页');
  });

  test('数出来的条数按媒介分开算', () => {
    const out = mkdtempSync(join(tmpdir(), 'doubak-filter2-'));
    generate({ canonical: mixed(), outDir: out });
    const read = (p) => readFileSync(join(out, 'content', p), 'utf-8');
    assert.match(read(markFilterPath('movie', 'done')), /douban_count: 2/);
    // 书那条也是 done，但**不能**被算进影视里
    assert.match(read(markFilterPath('book', 'done')), /douban_count: 1/);
  });

  test('**首页每个状态给一行封面加一个出口**，链到文件不写死固定链接', () => {
    const out = mkdtempSync(join(tmpdir(), 'doubak-filter3-'));
    generate({ canonical: mixed(), outDir: out });
    const home = readFileSync(join(out, 'content/_index.md'), 'utf-8');
    assert.match(home, /### 看过 2\n/);
    assert.match(home, /\[看全部 2 →\]\(movie\/done\/_index\.md\)/);
    assert.match(home, /\[看全部 1 →\]\(book\/done\/_index\.md\)/);
    // 写死 `/movie/done/` 的那种在打开 uglyURLs 之后全断，file:// 下更是
    // 每一条都掉进目录列表里。这条已经栽过一次，见 CLAUDE.md。
    // 封面路径是导出到 static 的，以 `/` 开头，属于例外。
    const links = [...home.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]);
    const bad = links.filter((u) => u.startsWith('/') && !u.startsWith('/covers/') && !u.startsWith('/uploads/'));
    assert.deepEqual(bad, [], '首页链接里出现了绝对路径');
  });

  test('**首页封面支持悬停展示标题**，且含引号的标题禁止截断链接属性', () => {
    // 首页那一行只有封面没有字，不给 title 的话想知道是哪一部就只能点进去。
    // `alt` 给读屏器、`title` 给鼠标——两者内容一样，用途不一样。
    const [p] = project({ marks: [mark()], subjects: [subject()] }).marks;
    assert.equal(
      coverStripItem(p, '/covers/x.jpg'),
      '- [![某部电影](/covers/x.jpg "某部电影")](movie/36838707.md)',
    );

    // 图片的 title 用双引号收尾——名字里的双引号不转义的话，链接从那儿就断了。
    // 实测这份档案里 112 个标题带引号或圆括号。
    const s2 = subject({ revisions: [{
      parser_version: 'p/1', first_observed_at: 'x', last_observed_at: 'x',
      fields: { title: 'Say "Hello" (2nd Edition)', cover_url: null, raw_meta: null },
      digests: {}, observations: [],
    }] });
    const [q] = project({ marks: [mark()], subjects: [s2] }).marks;
    assert.match(coverStripItem(q, '/covers/y.jpg'), /\(\/covers\/y\.jpg "Say \\"Hello\\" \(2nd Edition\)"\)/);
  });

  test('**title 里只转义反斜杠与双引号** —— 别的转了会显示出反斜杠', () => {
    // title 不是正文：里面的 `*` `_` `[` 不会被当成标记，转义它们只会让提示里
    // 真的多出几个反斜杠。
    assert.equal(mdTitleAttr('_(:з」∠)_ *星* [方]'), '_(:з」∠)_ *星* [方]');
    assert.equal(mdTitleAttr('说 "引号"'), '说 \\"引号\\"');
    assert.equal(mdTitleAttr('反斜杠\\结尾'), '反斜杠\\\\结尾');
  });

  test('**右侧渐隐遮罩仅应用于溢出行** —— 避免误导显示超出实际的数据量', () => {
    // 渐隐的意思是「后面还有」。而舞台剧一共只有 3 部作品——给一行 3 张图也淡出去，
    // 那是在暗示还有没显示出来的东西，而其实一个都没有。
    const css = readFileSync(join(THEME_DIR, 'static/site.css'), 'utf-8');
    assert.match(css, /ul:has\(> li:nth-child\(\d+\)\)[^{]*\{[^}]*mask-image/);
    assert.ok(
      !/\.section-home ul \{[^}]*mask-image/.test(css),
      '渐隐不该无条件加在每一行上',
    );
  });

  test('**没有本地封面的作品跳过，不占位** —— 行不会因此断掉', () => {
    // 上游被删的作品本来就没有封面。塞一张占位图会让「没有」看起来像「有一张空白的」，
    // 而留一个指向 doubanio 的地址会让一份号称离线可看的档案去联网。
    const out = mkdtempSync(join(tmpdir(), 'doubak-nocover-'));
    generate({ canonical: mixed(), outDir: out });
    const home = readFileSync(join(out, 'content/_index.md'), 'utf-8');
    // 没有 bundlesDir，一张封面都导不出来——于是一行都不该有，但「看全部」还在。
    assert.ok(!/^- !\[/m.test(home), '没有本地封面时不该产出封面行');
    assert.match(home, /\[看全部 2 →\]/);
    assert.ok(!/doubanio\.com/.test(home), '不许回退到 doubanio 的地址');
  });

  test('**首页小节的顺序与页眉导航同一份**', () => {
    // 两处对不上比顺序不对更难发现：一处改了另一处没改，页面上看着都「有道理」。
    // 常量在 pages.js 里 —— 排页面那一段是纯函数，扩展也在用同一份。
    const gen = readFileSync('src/pages.js', 'utf-8');
    const toml = readFileSync(join(THEME_DIR, 'hugo.toml'), 'utf-8');
    const found = /const SECTION_ORDER = \[([^\]]*)\]/.exec(gen);
    assert.ok(found, 'src/pages.js 里没找到 SECTION_ORDER —— 常量挪了地方，这条检查会变成空跑');
    const inGen = found[1]
      .split(',').map((x) => x.trim().replace(/'/g, '')).filter(Boolean);
    const inToml = /sectionOrder = \[([^\]]*)\]/.exec(toml)[1]
      .split(',').map((x) => x.trim().replace(/'/g, '')).filter(Boolean);
    assert.deepEqual(inGen, inToml);
    assert.equal(inGen[0], 'broadcast', '广播最不可替代，排第一');
  });

  test('**状态按 想看 → 在看 → 看过 排**，不按字母序', () => {
    // 字母序（doing/done/wish）读出来是「在看、看过、想看」——那是把内部标识的
    // 排序当成了人的顺序。首页与筛选片两处都得是这个次序。
    const gen = readFileSync('src/pages.js', 'utf-8');
    assert.match(gen, /const STATUS_ORDER = \['wish', 'doing', 'done'\]/);
    const chips = readFileSync(join(THEME_DIR, 'layouts/partials/statuschips.html'), 'utf-8');
    assert.match(chips, /slice "wish" "doing" "done"/);
  });

  test('**广播与长文在首页也给真的预览**，不只是一个数', () => {
    const out = mkdtempSync(join(tmpdir(), 'doubak-preview-'));
    generate({
      canonical: {
        marks: [mark()], subjects: [subject()], longform: [],
        broadcasts: [bc({ text: '这条要出现在首页上' })],
      },
      outDir: out,
    });
    const home = readFileSync(join(out, 'content/_index.md'), 'utf-8');
    assert.match(home, /这条要出现在首页上/, '广播预览没出现');
    assert.match(home, /\[看全部 1 条 →\]\(broadcast\/_index\.md\)/);
    // 出口要有文件可链——没有这个文件，Markdown 链到的是一个不存在的东西。
    assert.ok(existsSync(join(out, 'content/broadcast/_index.md')));
  });

  test('**广播给五条预览，长文给两条** —— 两个数字是分开的', () => {
    // 广播是首页上唯一能看见原话的地方（媒介小节是封面墙，长文是标题加摘要），
    // 所以给得比长文多。共用一个常量的话，调其中一个必然连累另一个：长文一条就
    // 占掉一屏，给五条等于把下面的小节全推下去。
    const out = mkdtempSync(join(tmpdir(), 'doubak-preview-n-'));
    const many = Array.from({ length: 8 }, (_, i) => bc(
      {
        text: `第${i}条`,
        posted_at: { raw: `2021-11-0${i + 1} 10:00:00`, iso: `2021-11-0${i + 1}T10:00:00+08:00`, precision: 'second' },
      },
      { upstream_id: `b${i}`, url: `https://www.douban.com/people/x/status/b${i}/` },
    ));
    generate({
      canonical: { marks: [mark()], subjects: [subject()], longform: [], broadcasts: many },
      outDir: out,
    });
    const home = readFileSync(join(out, 'content/_index.md'), 'utf-8');
    const shown = many.filter((_, i) => home.includes(`第${i}条`)).length;
    assert.equal(shown, 5, `首页上出现了 ${shown} 条广播预览`);
    // 而且是**最新的**五条：头插列表，旧的那三条不该占着位置。
    for (const i of [0, 1, 2]) {
      assert.ok(!home.includes(`第${i}条`), `第${i}条是较旧的一条，不该出现在预览里`);
    }
  });
});

describe('删除后重标：同一作品保持单一页面，且历史记录完整保留', () => {
  /**
   * ## 真实来源
   *
   * 《盗梦空间》2018-01-03 标过一次，2026-09-04 用户在豆瓣上删掉重标。豆瓣发了个新
   * 的条目 id（1299196346 → 4937138397），解析器据此如实分成两条记录——那是对的，
   * canonical 是事件日志。
   *
   * 而投影这一层原来一处判据都没有，于是踩到两个各自静默的毛病：
   *
   * 1. 两条标记生成**同一个文件名**，后写的整个盖掉先写的。git 上看不出来（页数
   *    没变、没有新增没有删除），只在那一页的 diff 里——2018 年的短评与标签就这么
   *    没了。
   * 2. `targetIndex` 只看 subjectId，两条就判「撞车」，于是**两条广播的链接与封面
   *    一起消失**，作品页上整个「说过什么」栏目也没了。而那正是这份档案最不可替代
   *    的部分：豆瓣自己已经不显示 2018 年那条了。
   */
  const reMarked = () => ({
    marks: [
      // 旧的那条：2018 标的，最后一次看到是上一次抓取。
      mark({
        upstream_id: '1299196346',
        subject: { id: '3541415', url: 'https://movie.douban.com/subject/3541415/', upstream_deleted: false },
        revisions: [{
          ...rev({
            status: 'done', rating: 5, comment: '2018 年写的那句',
            tags: ['心理'], marked_at: { raw: '2018-01-03', iso: '2018-01-03T00:00:00+08:00', precision: 'day' },
          }, '2018-01-03T00:00:00+08:00'),
          last_observed_at: '2026-09-04T09:53:12+10:00',
        }],
      }),
      // 新的那条：今天重标的，最后一次看到是这次抓取。
      mark({
        upstream_id: '4937138397',
        subject: { id: '3541415', url: 'https://movie.douban.com/subject/3541415/', upstream_deleted: false },
        revisions: [{
          ...rev({
            status: 'done', rating: 5, comment: '2026 年重标时写的',
            tags: ['2010'], marked_at: { raw: '2026-09-04', iso: '2026-09-04T00:00:00+08:00', precision: 'day' },
          }, '2026-09-04T19:42:51+10:00'),
          last_observed_at: '2026-09-04T19:42:51+10:00',
        }],
      }),
    ],
    subjects: [subject({ id: '3541415' })],
    longform: [],
    broadcasts: [bc({
      posted_at: { raw: '2018-01-03 21:15:28', iso: '2018-01-03T21:15:28+08:00', precision: 'second' },
      text: '2018 年那条广播', action: '看过', status: 'done', rating: 5,
      target_type: 'movie', target_id: '3541415',
    })],
  });

  test('只生成一个作品页，页头是**豆瓣现在还留着的**那一条', () => {
    const p = project(reMarked());
    const forSubject = p.marks.filter((m) => m.subjectId === '3541415');
    assert.equal(forSubject.length, 1, `一个作品出了 ${forSubject.length} 页`);
    // 判据是「最后一次看到」，不是 marked_at：补标一部老片时后者可以更早，
    // 而那条在豆瓣上仍然是现存的那一条。
    assert.equal(forSubject[0].comment, '2026 年重标时写的');
    assert.deepEqual(forSubject[0].tags, ['2010']);
  });

  test('**历史标记记录完整保留**，合并纳入时间线展示', () => {
    const p = project(reMarked());
    const m = p.marks.find((x) => x.subjectId === '3541415');
    const days = m.timeline.map((r) => (r.at ?? '').slice(0, 10));
    assert.ok(days.includes('2018-01-03'), `2018 年那次标记从时间线上没了：${JSON.stringify(days)}`);
    assert.ok(days.includes('2026-09-04'), '重标那次不在时间线上');
    // 那一行必须带着当时的分——「那一天给了几颗星」正是这条时间线存在的理由。
    const old = m.timeline.find((r) => (r.at ?? '').startsWith('2018-01-03'));
    assert.equal(old.rating, 5);
    assert.equal(old.status, 'done');
    // 版本数要把被顶掉的那条也算上，否则页面会说「只有 1 个版本」，
    // 而它下面的时间线明明列着两次标记。
    assert.equal(m.revisionCount, 2);
  });

  test('**没有广播兜底时，旧标记自己的短评也要留下**', () => {
    // 上一条里 2018 年那次同时存在于广播里，而广播精度到秒、会在归并时胜出
    // ——也就是说那条断言其实是被广播救活的，换个作品就未必。真正的判据是：
    // **被顶掉的那条标记本身**要进时间线。删掉重标发生在 2015 年标过、
    // 而广播早被删掉的作品上时，它是唯一的证据。
    const data = reMarked();
    data.broadcasts = [];
    const m = project(data).marks.find((x) => x.subjectId === '3541415');
    const texts = m.timeline.map((r) => r.text);
    assert.ok(texts.includes('2018 年写的那句'), `旧标记的短评没了：${JSON.stringify(texts)}`);
    assert.ok(texts.includes('2026 年重标时写的'), '新标记的短评没了');
  });

  test('**同一媒介的两条标记不是撞车**：广播照样接得回作品页', () => {
    const p = project(reMarked());
    const b = p.broadcasts[0];
    assert.ok(b.target, '广播的链接被判成撞车丢掉了 —— 页面上会退化成一行纯文字');
    assert.equal(b.target.subjectId, '3541415');
    assert.equal(b.target.medium, 'movie');
  });

  test('**反过来也要接**：那条广播要进作品页的时间线，而且带着秒', () => {
    // 上一条查的是「广播卡片 → 作品页」，这一条查的是「作品页 ← 广播」。两条
    // 判据分别在 `targetIndex` 与 `broadcastsBySubject` 里，各写一份——一边接得回
    // 而另一边接不回的话，广播卡片上有链接、作品页上却没有那段历史，两边都看不
    // 出是谁错了。
    //
    // 判据是**秒**：标记只到天（canonical 补成 T00:00:00），只有广播带秒。
    // 那一行退化成 'day' 就说明它是标记那一侧来的，广播根本没接进来。
    const m = project(reMarked()).marks.find((x) => x.subjectId === '3541415');
    const old = m.timeline.find((r) => (r.at ?? '').startsWith('2018-01-03'));
    assert.equal(old.precision, 'second', '2018 那一行不是广播来的 —— 广播没接进时间线');
    assert.equal(old.source, 'broadcast');
    assert.equal(old.text, '2018 年那条广播');
  });

  test('**跨媒介撞车照旧不接** —— 这条规则本来要防的就是它', () => {
    // 不同媒介的 id 各自编号，理论上会撞。接错了是档案在说假话，而且看不出来。
    const p = project({
      marks: [
        mark({ medium: 'movie', upstream_id: 'a', subject: { id: '999', url: 'https://movie.douban.com/subject/999/', upstream_deleted: false } }),
        mark({ medium: 'book', upstream_id: 'b', subject: { id: '999', url: 'https://book.douban.com/subject/999/', upstream_deleted: false } }),
      ],
      subjects: [], longform: [],
      broadcasts: [bc({ text: '说了点什么', target_type: 'movie', target_id: '999' })],
    });
    assert.equal(p.broadcasts[0].target, null, '撞车了还硬接 —— 页面会指向另一部作品');
    // 而两个作品页都还在：撞车影响的是「广播接不接得回去」，不是「作品有没有页」。
    assert.equal(p.marks.filter((m) => m.subjectId === '999').length, 2);
  });

  test('**挑哪一条是全序判据** —— 否则同一份 canonical 生成两次可能不一样', () => {
    // 与 bundle 去重那次同一条教训：V8 的 sort 是稳定的，缺一层判据时结果由输入
    // 次序决定，而那看起来还很稳。所以要拿**打乱过的输入**喂它，不能只跑一遍。
    const at = '2026-09-04T12:00:00+10:00';
    const one = (upstreamId) => ({
      medium: 'movie',
      upstream_id: upstreamId,
      subject: { id: '3541415', title: '盗梦空间' },
      revisions: [{
        last_observed_at: at,
        fields: { marked_at: { iso: '2018-01-03T00:00:00+08:00' }, status: 'done' },
      }],
    });
    const a = one('1299196346');
    const b = one('4937138397');
    const pick = (marks) => project({ marks, subjects: [], longform: [], broadcasts: [], doulists: [] })
      .marks[0].upstreamId ?? null;
    // 两个时间戳都一样时，第三层（上游 id）说了算，而且与次序无关。
    assert.equal(pick([a, b]), pick([b, a]), '换个次序就挑出了另一条');
  });

  test('**判据要与导出适配器逐条一致** —— 不然站点与 NeoDB 会各留一条', () => {
    // 那边决定 NeoDB 上留哪一条，这边决定站点上哪一条当页头。挑得不一样的话，
    // 同一个作品在两处是两条不同的记录，而两边都不报错。
    const src = readFileSync(new URL('../src/projection.js', import.meta.url), 'utf-8');
    const block = /const sorted = \[\.\.\.g\]\.sort\(\(a, b\) => \{([\s\S]*?)\}\);/.exec(src);
    assert.ok(block, '找不到那段排序 —— 是不是改写法了？');
    assert.match(block[1], /seenAt\(a\) !== seenAt\(b\)/, '第一层该是「最后一次看到」');
    assert.match(block[1], /markedAt\(a\) !== markedAt\(b\)/, '第二层该是标记日期');
    assert.match(block[1], /upstream_id/, '缺第三层 —— 那就不是全序');
  });
});

/** 造一条 canonical 广播。 */
const bc = (fields, over = {}) => ({
  canonical_version: 'canonical/1.0',
  identity_layer: 'upstream_id',
  upstream_id: '3669403283',
  url: 'https://www.douban.com/people/82160871/status/3669403283/',
  revisions: [{
    parser_version: 'p/1',
    first_observed_at: '2026-08-01T00:00:00+08:00',
    last_observed_at: '2026-08-01T00:00:00+08:00',
    fields: {
      posted_at: { raw: '2021-11-28 20:25:21', iso: '2021-11-28T20:25:21+08:00', precision: 'second' },
      text: null, action: null, status: null, target_type: null, target_id: null, images: [],
      ...fields,
    },
    digests: {}, observations: [],
  }],
  ...over,
});

/**
 * 去掉每条广播的时间戳标题之后的正文。
 *
 * ## 为什么要有这个
 *
 * 原来三条测试写的是 `assert.ok(!/douban\.com/.test(块))` —— 而它们要守的性质是
 * **「接不回本地的内容不许变成站外链接」**：接不回作品页的作品名、接不回本地长文
 * 的全文。整块禁止 `douban.com` 是那个性质的**代理**，两者在「站点上一个站外链接
 * 都没有」的年代恰好等价。
 *
 * 加上时间戳那个豆瓣永久链接（出处，与作品页的「豆瓣原页」同一件事）之后，
 * 代理与本体就分了家 —— 那三条测试会把一个正确的改动指控成它本来要抓的那个 bug。
 * 这是这个项目记过三次的形状（「修订数恒等于记录数」「每次修订都必须推进状态」
 * 「省下的时间是数量级的」），而记下的结论是：**宁可用三行断言真正的性质，
 * 也不要用一行断言它的代理。**
 *
 * 所以判据收窄成「**除了时间戳那一行，正文里不许有 douban.com**」。
 * 出处仍然只有一处，且是带标签的出口；内容仍然一个站外链接都没有。
 */
const bodyAfterHeading = (text) => text.split('\n')
  // 时间戳标题，和紧跟它的那一行出处（`[豆瓣原页](… "…")`）。**只认整行完全等于
  // 这个形状的**——写成「含有 豆瓣原页 就跳过」的话，正文里真出现一个回退链接、
  // 而它恰好也带这四个字时，就被这条辅助函数悄悄放行了。
  .filter((ln) => !/^### /.test(ln) && !/^\[豆瓣原页\]\(\S+ "[^"]+"\)$/.test(ln))
  .join('\n');

describe('广播', () => {
  test('按月归档，月内倒序', () => {
    // 头插列表，新的在上。这与抓取方向、与「上面的都抓到了」那个不变量一致。
    const list = [
      { postedAtRaw: '2021-11-02 10:00:00', postedAt: '2021-11-02T10:00:00+08:00', text: '早', images: [], action: null, target: null },
      { postedAtRaw: '2021-11-28 20:25:21', postedAt: '2021-11-28T20:25:21+08:00', text: '晚', images: [], action: null, target: null },
    ];
    const text = broadcastMonthPage('2021-11', list);
    assert.ok(text.indexOf('晚') < text.indexOf('早'), '月内应当倒序');
    assert.match(text, /^title: "2021年11月"$/m);
    assert.equal(broadcastMonthPath('2021-11'), 'broadcast/2021-11.md');
  });

  test('**缺少时间戳的广播禁止虚构日期** —— 避免导致 Hugo 构建失败', () => {
    // 3411 条 2026 年抓到的广播全都带时间，所以这条路一直没人走过。而前代工具
    // 2014 年抓下来的档案里有一条「MewX 开始收听自己的豆瓣FM」——豆瓣自己生成的
    // 系统动态，整条没有 created_at。解析器如实记成 posted_at: null。
    //
    // 原来的产出是 `title: "未知年NaN月"` 与 `date: "未知-01"`，而后者让 Hugo
    // 报 `the "date" front matter field is not a parsable date` 并**中止整站构建**。
    // 一条 2014 年的系统广播，让整个站点生成不出来。
    assert.equal(monthOf({ postedAtRaw: null, postedAt: null }), UNDATED);

    const text = broadcastMonthPage(UNDATED, [
      { postedAtRaw: null, postedAt: null, text: null, images: [], action: '开始收听自己的豆瓣FM', target: null },
    ]);
    assert.match(text, /^title: "时间未知"$/m, '标题里不能出现 NaN');
    assert.doesNotMatch(text, /NaN/);
    // **整个字段不写，而不是写一个假日期。** frontMatter() 跳过 undefined，
    // 于是 Hugo 给这一页零值日期，ByDate.Reverse 把它排在最后——正是它该在的位置。
    assert.doesNotMatch(text, /^date:/m, '没有时间就不该有 date 字段');
    // 内容照样要在：丢掉它才是真的损失。
    assert.match(text, /开始收听自己的豆瓣FM/);

    // 正常月份一个字都没变。
    const ok = broadcastMonthPage('2021-11', [
      { postedAtRaw: '2021-11-02 10:00:00', postedAt: '2021-11-02T10:00:00+08:00', text: '早', images: [], action: null, target: null },
    ]);
    assert.match(ok, /^date: 2021-11-01$/m);
  });

  test('**按本地时间切月，不按 UTC**', () => {
    // canonical 的时间戳带 +08:00。按 UTC 切的话，每月头八小时的广播会掉到
    // 上一个月去——一个不报错、只让归档悄悄错位的 bug。
    assert.equal(monthOf({ postedAtRaw: '2021-11-01 03:00:00', postedAt: '2021-11-01T03:00:00+08:00' }), '2021-11');
  });

  test('**带正文的条数单独给** —— 总数里大部分是纯标记动作', () => {
    // 实测 3394 条里只有 804 条带正文。只报总数会让「我写了多少东西」看起来
    // 比实际多四倍。
    const list = [
      { postedAtRaw: '2021-11-02 10:00:00', text: '写了字', images: [], action: null, target: null },
      { postedAtRaw: '2021-11-03 10:00:00', text: null, images: [], action: '想看', target: null },
    ];
    const text = broadcastMonthPage('2021-11', list);
    assert.match(text, /^douban_count: 2$/m);
    assert.match(text, /^douban_with_text: 1$/m);
  });

  test('接得回本地作品页就接，接不回来只留文字 —— **不回退到豆瓣 URL**', () => {
    // 回退到豆瓣的话，一份号称离线可看的档案会为了一个链接去联网。
    const linked = broadcastMonthPage('2021-11', [{
      postedAtRaw: '2021-11-02 10:00:00', text: null, images: [],
      action: '想看', target: { medium: 'movie', subjectId: '37450627', title: '痴迷' },
    }]);
    // **链接指向那个 .md 文件，不是某种 URL 方案。** 硬编码 `/movie/123/` 的话，
    // SSG 一改固定链接方案（Hugo 的 uglyURLs 就够了）这些链接就全断——
    // 而 file:// 下浏览器会把它们显示成目录列表。
    assert.match(linked, /想看 \[痴迷\]\(\.\.\/movie\/37450627\.md\)/);

    // **url 必须给上**：不给的话回退根本无从发生，这条测试就只是在测「undefined
    // 不会被拼进字符串」，而那不是要守的性质。
    const bare = broadcastMonthPage('2021-11', [{
      postedAtRaw: '2021-11-02 10:00:00', text: null, images: [], action: '想看', target: null,
      url: 'https://www.douban.com/people/82160871/status/3669403283/',
    }]);
    assert.match(bare, /^想看$/m);
    // 正文里一个站外链接都没有；时间戳那一行的永久链接是**出处**，另说。
    assert.ok(!/douban\.com/.test(bodyAfterHeading(bare)),
      '接不回本地作品页时，作品名不许变成豆瓣链接');
    // **标题本身不是链接**：锚点是 SSG 从标题文字生成的，站内固定链接靠它。
    assert.match(bare, /^### 2021-11-02 10:00:00$/m, '时间戳是纯文字，不是链接');
    assert.match(bare, /^\[豆瓣原页\]\(https:\/\/www\.douban\.com\/people\/\S+ "[^"]+"\)$/m,
      '出处单独一行 —— 与作品页的「豆瓣原页」同一件事');
  });

  test('**出处那个链接必须带 title** —— 主题靠它认出这一段', () => {
    // 主题要把这一段收成时间戳右端的角标，就得先认出「哪一段是出处」。
    // 原来认的是「时间戳标题紧跟着的、整段只有一个站外链接的那一段」——那是个
    // **代理**：它与「这一段是出处」只在「没有别的段落长这样」时等价。
    //
    // 实测这份档案 3503 条广播里 10 条没有出处，同时站点上有 3 段正文整段只是
    // 一个裸链接（Goldmark 的 linkify 会自动把它变成 `<a>`）。今天这两组没撞上，
    // 撞上的那天用户写的那句话会被当成出处**收成一枚图标**——正文静默消失。
    //
    // `title` 是 CommonMark 核心语法（换任何 SSG 都渲染成 `title=`），而 linkify
    // 自动生成的链接永远没有 title，判据因此是精确的而不是巧合的。
    const text = broadcastMonthPage('2021-11', [{
      postedAtRaw: '2021-11-02 10:00:00', text: '随便说说', images: [], action: null, target: null,
      url: 'https://www.douban.com/people/82160871/status/3669403283/',
    }]);
    assert.ok(text.includes(`"${SOURCE_LINK_TITLE}"`), '出处链接要带上 title');
    // 正文里那些链接**一个都不许带 title**，否则主题会把它们也当成出处。
    for (const m of text.matchAll(/\[[^\]]*\]\(([^)]*)\)/g)) {
      if (m[0].includes(SOURCE_LINK_TITLE) || m[0].includes(REPLY_SNAPSHOT_LINK_TITLE)) continue;
      assert.ok(!/ "/.test(m[1]), `正文链接不该带 title：${m[0]}`);
    }
  });

  test('没有出处时不留空段落', () => {
    // 实测 3503 条里有 10 条抽不到 `data-status-url`。留个空段落的话，主题那条
    // 「标题紧跟着的那一段」会落到正文头上。
    const text = broadcastMonthPage('2021-11', [{
      postedAtRaw: '2021-11-02 10:00:00', text: '随便说说', images: [],
      action: null, target: null, url: null,
    }]);
    assert.match(text, /^### 2021-11-02 10:00:00\n\n随便说说$/m,
      '没有出处时，标题下面紧跟着的就是正文');
  });

  test('**没有动作词的广播也要接回作品页**', () => {
    // 第一版把链接挂在 if (b.action) 里，于是转发、纯发言这类没有动作词、
    // 却明确指着某个作品的广播在页面上与那个作品完全断开——而 target_id
    // 就在数据里。断开的理由是代码结构而不是数据没有，那就是 bug。
    const text = broadcastMonthPage('2021-11', [{
      postedAtRaw: '2021-11-02 10:00:00', text: '随便说说', images: [],
      action: null, target: { medium: 'movie', subjectId: '123', title: '某片' },
    }]);
    assert.match(text, /\[某片\]\(\.\.\/movie\/123\.md\)/);
  });

  test('**作品 id 撞车时一律不接** —— 接错了比不接严重得多', () => {
    // 广播上只有 data-object-id，没有媒介。撞了还硬接的话，页面上会出现一条
    // 指向另一部作品的链接：不接只是少个链接，接错了是档案在说假话，而且看不出来。
    const marks = [
      { canonical_version: 'c', identity_layer: 'upstream_id', upstream_id: '1',
        account: {}, medium: 'movie', subject: { id: '999', url: null, upstream_deleted: false },
        revisions: [rev({}, 'x')] },
      { canonical_version: 'c', identity_layer: 'upstream_id', upstream_id: '2',
        account: {}, medium: 'game', subject: { id: '999', url: null, upstream_deleted: false },
        revisions: [rev({}, 'x')] },
    ];
    const p = project({ marks, subjects: [], broadcasts: [bc({ action: '想看', target_id: '999' })] });
    assert.equal(p.broadcasts[0].target, null, 'id 撞车时不该接');
  });

  test('**被截断的广播必须在页面上说出来**', () => {
    // 显示半截正文而不声明，站点就在替档案说假话。
    const lf = (kind, id) => ({
      canonical_version: 'canonical/1.3', identity_layer: 'upstream_id',
      kind, upstream_id: id, account: { user_id: '82160871' }, url: `https://www.douban.com/${kind}/${id}/`,
      revisions: [rev({ title: '对应长文', body: '完整正文', visibility: 'public' }, '2021-11-01T00:00:00+08:00')],
    });
    const p = project({
      longform: [lf('note', '872015292'), lf('note', '496284296')],
      broadcasts: [
        bc({
          text: '开头一段', text_truncated: true,
          full_text_url: 'https://www.douban.com/note/872015292/',
        }),
        bc({
          text: '新版日记开头', text_truncated: true,
          full_text_url: 'https://www.douban.com/topic/496284296/?_spm_id=example',
        }),
      ],
    });
    assert.equal(p.broadcasts[0].textTruncated, true);
    assert.deepEqual(p.broadcasts[0].fullText, { kind: 'note', id: '872015292' });
    assert.deepEqual(p.broadcasts[1].fullText, { kind: 'note', id: '496284296' });
    const text = broadcastMonthPage('2021-11', p.broadcasts);
    assert.match(text, /豆瓣在这里截断了/);
    // 全文接回**本地**那一页，不是豆瓣。
    assert.match(text, /\.\.\/note\/872015292\.md/);
    assert.match(text, /\.\.\/note\/496284296\.md/);
    assert.ok(!/douban\.com/.test(bodyAfterHeading(text)),
      '全文接回本地那一页，不许回退到豆瓣的 URL');
  });

  test('**长广播 /topic/ 或缺失长文不得误链到不存在的 note**', () => {
    // `/topic/<id>/` 也用于不会进入日记列表的长广播；没有对应 longform 记录时，
    // 绝不能生成指向 `../note/<id>.md` 的死链，也不能把它误称为「这篇日记」。
    const noteWithSameId = {
      canonical_version: 'canonical/1.3', identity_layer: 'upstream_id',
      kind: 'note', upstream_id: '7001', account: { user_id: '82160871' },
      url: 'https://www.douban.com/note/7001/',
      revisions: [rev({ title: '同名 id 的日记', body: '正文', visibility: 'public' }, '2021-11-01T00:00:00+08:00')],
    };
    const p = project({
      longform: [noteWithSameId],
      broadcasts: [
        bc({
          text: '长广播截断正文...', text_truncated: true,
          full_text_url: 'https://www.douban.com/topic/503888148/?_spm_id=ODIx',
        }),
        bc({
          text: '缺失日记截断正文...', text_truncated: true,
          full_text_url: 'https://www.douban.com/note/999999999/',
        }),
        bc({
          text: '跨类型同 id 评论截断正文...', text_truncated: true,
          full_text_url: 'https://movie.douban.com/review/7001/',
        }),
        bc({
          text: '非豆瓣域名不得误匹配...', text_truncated: true,
          full_text_url: 'https://evil.test/note/7001/',
        }),
      ],
    });
    for (const b of p.broadcasts) {
      assert.equal(b.textTruncated, true);
      assert.equal(b.fullText, null);
    }
    const text = broadcastMonthPage('2021-11', p.broadcasts);
    assert.equal((text.match(/全文不在档案里/g) ?? []).length, 4);
    assert.doesNotMatch(text, /全文在这篇日记里/);
    assert.doesNotMatch(text, /全文在这篇评论里/);
    assert.doesNotMatch(text, /\.\.\/(?:note|review)\//);
    assert.ok(!/douban\.com/.test(bodyAfterHeading(text)),
      '接不回本地长文时只说被截断，仍然不给豆瓣链接');

    // 私密日记被默认过滤掉后，指向它的广播也不得留下死链。
    const out = mkdtempSync(join(tmpdir(), 'doubak-truncated-private-note-'));
    generate({
      canonical: {
        marks: [], subjects: [],
        longform: [{
          canonical_version: 'canonical/1.3', identity_layer: 'upstream_id',
          kind: 'note', upstream_id: '888888', account: { user_id: '82160871' },
          url: 'https://www.douban.com/note/888888/',
          revisions: [rev({ title: '私密日记', body: '仅自己可见', visibility: 'private', restricted_by: 'author' }, '2021-11-01T00:00:00+08:00')],
        }],
        broadcasts: [bc({
          text: '公开广播提及私密日记...', visibility: 'public', text_truncated: true,
          full_text_url: 'https://www.douban.com/note/888888/',
        })],
      },
      outDir: out,
    });
    assert.equal(existsSync(join(out, 'content/note/888888.md')), false);
    const monthMd = readFileSync(join(out, 'content/broadcast/2021-11.md'), 'utf8');
    assert.match(monthMd, /全文不在档案里/);
    assert.doesNotMatch(monthMd, /\.\.\/note\/888888\.md/);
  });

  test('接不回本地长文时只说被截断，仍然不给豆瓣链接', () => {
    const p = project({ broadcasts: [bc({
      text: '开头', text_truncated: true, full_text_url: 'https://www.douban.com/something/else/',
    })] });
    assert.equal(p.broadcasts[0].fullText, null);
    const text = broadcastMonthPage('2021-11', p.broadcasts);
    assert.match(text, /全文不在档案里/);
    assert.ok(!/douban\.com/.test(bodyAfterHeading(text)),
      '接不回本地长文时只说被截断，仍然不给豆瓣链接');
  });

  test('没被截断的广播不该冒出这句话', () => {
    const p = project({ broadcasts: [bc({ text: '完整的一条' })] });
    assert.ok(!/截断/.test(broadcastMonthPage('2021-11', p.broadcasts)));
  });

  test('附图换成本地路径', () => {
    const p = project({ broadcasts: [bc({ images: ['https://img1.doubanio.com/x/p1.jpg'] })] });
    assert.deepEqual(p.broadcasts[0].images, ['https://img1.doubanio.com/x/p1.jpg']);
    const text = broadcastMonthPage('2021-11', p.broadcasts, {
      images: { 'https://img1.doubanio.com/x/p1.jpg': '/uploads/p1.jpg' },
    });
    assert.match(text, /!\[\]\(\/uploads\/p1\.jpg\)/);
  });

  test('**没导出成本地的图要报出来** —— 它不是「缺」，它会去豆瓣取', () => {
    // 这是这份档案唯一会悄悄失去「离线可看」的地方：没导出到本地的图，页面上留的是
    // doubanio 的原始 URL。保留 URL 本身是对的（至少说明「这儿本来有张图」），
    // 但代价必须说出来——那一张从此需要豆瓣还活着才看得见。
    //
    // 原来 CLI 写的是「页面上会缺」，那句话是错的，而且错得让人以为已经知道后果了。
    const out = mkdtempSync(join(tmpdir(), 'doubak-remote-'));
    // 不给 bundlesDir：一张图都导不出来，于是每一张都只能留原始 URL。
    const r = generate({
      canonical: {
        marks: [mark()], subjects: [subject()], longform: [],
        broadcasts: [bc({ images: ['https://img1.doubanio.com/x/p1.jpg'] })],
      },
      outDir: out,
    });
    assert.ok(r.images.remote.includes('https://img1.doubanio.com/x/p1.jpg'), '广播附图该被数进去');
    // **封面【不】算进去。** 这一行原来断言的正好相反，而它自从封面那个回归被
    // 修好之后就一直在钉着一句假话：`markPage()` 现在取不到本地封面就什么都不写，
    // 所以那个 URL 根本没留在页面上。一条说「页面上留的是 doubanio 的地址」的
    // 告警，把一个并没有留在页面上的东西数了进去。
    //
    // 没有本地封面照样会被报，走的是 `missing`——那才是它的性质。
    assert.ok(
      !r.images.remote.includes('https://img1.doubanio.com/x.jpg'),
      '封面没导出成本地时页面上是【没有封面】，不是留了个远程地址',
    );
    // 去重：同一张图出现在多处只算一次，否则这个数会比真实张数大。
    assert.equal(r.images.remote.length, new Set(r.images.remote).size);
  });

  test('**生成产物中严禁包含任何 doubanio 封面地址**', () => {
    // 上一条断言的是「数字里没有它」，这一条断言的是「页面上没有它」。两条都要：
    // 只留前者的话，哪天封面又退回豆瓣的 URL，那个数字仍然是 0，而离线保证已经破了。
    const out = mkdtempSync(join(tmpdir(), 'doubak-nocover-'));
    const r = generate({
      canonical: { marks: [mark()], subjects: [subject()], longform: [], broadcasts: [] },
      outDir: out,
    });
    // **从盘上读，不读返回值。** `generate()` 不返回 files——第一版写成
    // `for (const [rel, text] of r.files ?? [])`，那是个空循环，永远绿。
    const md = [];
    const walk = (d) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const abs = join(d, e.name);
        if (e.isDirectory()) walk(abs);
        else if (e.name.endsWith('.md')) md.push([abs, readFileSync(abs, 'utf-8')]);
      }
    };
    walk(join(out, 'content'));
    assert.ok(md.length > 0, `没扫到任何 .md，这条测试等于没跑（marks ${r.marks}）`);
    for (const [abs, text] of md) {
      assert.ok(!/douban_cover:.*doubanio/.test(text), `${abs} 里的 douban_cover 指向了 doubanio`);
    }
  });

  test('图都在档案里时，这个数是 0 —— 判据不能永远为真', () => {
    const out = mkdtempSync(join(tmpdir(), 'doubak-remote0-'));
    const r = generate({
      canonical: {
        marks: [], subjects: [], longform: [], broadcasts: [],
      },
      outDir: out,
    });
    assert.deepEqual(r.images.remote, []);
  });

  test('**广播里的星数是「那一天给了几颗」** —— 与作品页那个最新的分不是一回事', () => {
    // 标记页只留最新那个分（改一次覆盖一次，豆瓣不留历史），而广播发布即冻结。
    // 实测这份档案里 17 部作品的分在不同广播之间变过——那份变化史豆瓣自己都没有，
    // 只有逐条列出来才看得见。
    const p = project({
      marks: [mark()], subjects: [subject()],
      broadcasts: [bc({ target_id: '36838707', action: '看过', status: 'done', rating: 4 })],
    });
    const text = broadcastMonthPage('2021-11', p.broadcasts, {});
    // 画满五颗、空的用 ☆——只写「4 星」的话，读者得自己记住满分是几。
    assert.match(text, /★★★★☆/);

    // 作品页的时间线上也要有。
    const [pm] = p.marks;
    assert.match(markPage(pm), /★★★★☆/);
  });

  test('没打分就什么都不画 —— **0 星和没打分是两件事**', () => {
    const p = project({
      marks: [mark()], subjects: [subject()],
      broadcasts: [bc({ target_id: '36838707', action: '想看', status: 'wish' })],
    });
    const text = broadcastMonthPage('2021-11', p.broadcasts, {});
    assert.ok(!/★|☆/.test(text), '没打分的广播不该出现星');
  });

  test('广播和原页的评分各自保留，不把后来评分挂到广播上', () => {
    // 原页后来出现的评分不能被误读为广播发布时的评分。
    const p = project({
      marks: [mark({
        revisions: [rev({ status: 'done', rating: 5, comment: '标记页上的短评' }, '2026-08-01T00:00:00+08:00')],
      })],
      subjects: [subject()],
      broadcasts: [bc({
        target_id: '36838707', action: '看过', status: 'done', text: null, rating: null,
        posted_at: { raw: '2026-08-01 20:00:00', iso: '2026-08-01T20:00:00+08:00', precision: 'second' },
      })],
    });
    const [pm] = p.marks;
    assert.equal(pm.timeline.length, 2);
    assert.equal(pm.timeline.find((r) => r.source === 'mark').rating, 5);
    const broadcast = pm.timeline.find((r) => r.source === 'broadcast');
    assert.equal(broadcast.rating, null);
    assert.equal(broadcast.atRaw, '2026-08-01 20:00:00');
  });

  test('**「看过 X」那一行配一张作品封面** —— 与豆瓣一样', () => {
    const p = project({
      marks: [mark()], subjects: [subject()],
      broadcasts: [bc({ target_id: '36838707', action: '看过', status: 'done' })],
    });
    const text = broadcastMonthPage('2021-11', p.broadcasts, {
      covers: { 36838707: '/covers/x.jpg' },
    });
    // **封面必须排在这一行的最前面。** 主题让它 float: left，而浮动跳不到同一行里
    // 排在它前面的文字前面去——写成「看过 [封面]作品名」的话，页面上就真的是那个
    // 样子，封面卡在动作词与作品名之间。CSS 那边怎么调都没用，顺序得在这儿定。
    assert.match(
      text,
      /\[!\[某部电影\]\(\/covers\/x\.jpg\)\]\(\.\.\/movie\/36838707\.md\) 看过 \[某部电影\]\(\.\.\/movie\/36838707\.md\)/,
    );
    // 图片链接必须有个说得出口的名字：alt 留空会让它变成一个念不出名字的链接。
    assert.ok(!/!\[\]\(\/covers/.test(text), '封面的 alt 不许是空的');
  });

  test('**条目被平台删除但广播中保留标题时** —— 如实展示名称但不生成链接', () => {
    // 条目被删之后标记列表里就没有它了，而广播还在。页面上原来只剩「想看」两个字
    // 后面空着，看起来像抓漏了——而名字一直就在广播的卡片里（发布即冻结，
    // 所以那是那一刻的名字）。实测 162 条这样的广播，104 条是真作品。
    const p = project({
      marks: [], subjects: [],
      broadcasts: [bc({
        target_id: '35284243', target_title: '莫阿娜 Moana (2026)',
        action: '想看', status: 'wish', text: '最后一部真人版 看看咋样',
      })],
    });
    const text = broadcastMonthPage('2026-01', p.broadcasts, {});
    assert.match(text, /想看 莫阿娜 Moana \(2026\)/);
    // **作品名不给链接**：本地没有那一页，也不回退到豆瓣——把内容变成站外链接，
    // 这份存档就从「豆瓣的替代品」退回成「豆瓣的指路牌」。
    // （时间戳那一行的永久链接是**出处**，不在这条管辖范围内，见 bodyAfterHeading。）
    assert.ok(!/douban\.com/.test(bodyAfterHeading(text)), '作品名不许回退到豆瓣的地址');
  });

  test('**接不回作品也要显示星数** —— 星与接不接得回来没有关系', () => {
    // 原来星只写在「接得回本地页」那一支里，于是条目被删的广播连星都不见了。
    const p = project({
      marks: [], subjects: [],
      broadcasts: [bc({ target_id: '9', target_title: '某部被删的片', action: '看过', status: 'done', rating: 4 })],
    });
    assert.match(broadcastMonthPage('2026-01', p.broadcasts, {}), /看过 某部被删的片 ★★★★☆/);
  });

  test('**条目被删但本地还有那一页时，照样给链接**', () => {
    // 作品名在 canonical 里是 null（「未知作品」是豆瓣的占位符，不进档案），
    // 但那一页在本地是有的，上面还有用户自己写的短评与评分——链过去比不链有用。
    // 页面上的说法与作品页自己那一页的标题同源，两处不会长歪。
    const dead = subject({ id: '7', upstream_deleted: true, revisions: [{
      parser_version: 'p/1', first_observed_at: 'x', last_observed_at: 'x',
      fields: { title: null, cover_url: null, raw_meta: null }, digests: {}, observations: [],
    }] });
    const m = mark({ subject: { id: '7', url: null, upstream_deleted: true } });
    const p = project({
      marks: [m], subjects: [dead],
      broadcasts: [bc({ target_id: '7', action: '玩过', status: 'done', rating: 4 })],
    });
    const text = broadcastMonthPage('2025-07', p.broadcasts, {});
    assert.match(text, /玩过 \[未知作品\]\(\.\.\/movie\/7\.md\) ★★★★☆/);
  });

  test('**动作自带冒号时不再多一个空格**', () => {
    // 「关注榜单：」这类动作自带冒号，加空格就成了「关注榜单： 高分无厘头电影榜」。
    const p = project({
      marks: [], subjects: [],
      broadcasts: [bc({ target_id: '7692', target_title: '高分无厘头电影榜', action: '关注榜单：', status: null })],
    });
    assert.match(broadcastMonthPage('2025-07', p.broadcasts, {}), /关注榜单：高分无厘头电影榜/);
  });

  test('接得回本地作品页时，以本地那一份为准', () => {
    // 两者都在时用本地页：那是更完整的记录（有封面、有评分、有完整的时间线）。
    const p = project({
      marks: [mark()], subjects: [subject()],
      broadcasts: [bc({ target_id: '36838707', target_title: '卡片上的旧名字', action: '看过', status: 'done' })],
    });
    const text = broadcastMonthPage('2021-11', p.broadcasts, {});
    assert.match(text, /看过 \[某部电影\]\(\.\.\/movie\/36838707\.md\)/);
    assert.ok(!/卡片上的旧名字/.test(text));
  });

  test('没有封面就只剩文字链接 —— **不放占位图**', () => {
    // 上游被删的作品本来就没有封面（实测 13 条）。塞一张占位图会让「没有」
    // 看起来像「有一张空白的」。
    const p = project({
      marks: [mark()], subjects: [subject()],
      broadcasts: [bc({ target_id: '36838707', action: '看过', status: 'done' })],
    });
    const text = broadcastMonthPage('2021-11', p.broadcasts, {});
    assert.match(text, /看过 \[某部电影\]\(\.\.\/movie\/36838707\.md\)/);
    assert.ok(!/!\[\]/.test(text.split('## ')[0] + text), '不该凭空多出一张图');
  });

  test('**作品名要转义** —— 它是豆瓣给的字，正被塞进 Markdown 的链接文字里', () => {
    // 实测这份档案里 6 个标题带方括号（`Fate/stay night [Heaven's Feel]`）、
    // 5 个带下划线（`SAC_2045`）。今天它们恰好都是平衡的、恰好都在词中间，
    // 所以侥幸没出事——「恰好没事」不是判据。
    const s = subject({ revisions: [{
      parser_version: 'p/1', first_observed_at: 'x', last_observed_at: 'x',
      fields: { title: "Fate/stay night [Heaven's Feel]", cover_url: null, raw_meta: null },
      digests: {}, observations: [],
    }] });
    const p = project({
      marks: [mark()], subjects: [s],
      broadcasts: [bc({ target_id: '36838707', action: '想看', status: 'wish' })],
    });
    const text = broadcastMonthPage('2021-11', p.broadcasts, {});
    assert.match(text, /\\\[Heaven's Feel\\\]/, '方括号必须转义，否则链接会被截断');
  });

  test('**一条广播的附图写在同一行里** —— 一张一段就是一列铺满宽度的大图', () => {
    // 实测这份档案里一条广播最多带 18 张。一张一段的话每张各占一个 `<p>`，
    // 在页面上就是十八屏，正文被推到看不见。同一行则渲染成一个 `<p>` 里的
    // 若干 `<img>`，主题给个高度上限就自动排成会换行的一排。
    const urls = ['https://img1.doubanio.com/a.jpg', 'https://img1.doubanio.com/b.jpg'];
    const p = project({ broadcasts: [bc({ images: urls })] });
    const text = broadcastMonthPage('2021-11', p.broadcasts, {
      images: { [urls[0]]: '/uploads/a.jpg', [urls[1]]: '/uploads/b.jpg' },
    });
    assert.match(text, /\[!\[\]\(\/uploads\/a\.jpg\)\]\(\/uploads\/a\.jpg\) \[!\[\]\(\/uploads\/b\.jpg\)\]\(\/uploads\/b\.jpg\)/);
    // 缩略之后要能点开看原图，所以每张都链到自己。
    assert.ok(!/\n!\[\]\(\/uploads\/b/.test(text), '第二张不该另起一段');
  });

  test('**版式交给主题，正文里不塞 HTML**', () => {
    // 塞了就得开 unsafe，而那等于让用户文本里的 HTML 在 GitHub Pages 上执行。
    // 所以缩略是 CSS 的事，Markdown 这一侧只是把它们放在同一行。
    const p = project({ broadcasts: [bc({ images: ['https://img1.doubanio.com/a.jpg'] })] });
    const text = broadcastMonthPage('2021-11', p.broadcasts, {});
    assert.ok(!/<div|<img|<figure/.test(text), '广播页的 Markdown 里出现了 HTML');
  });
});

describe('Hugo 骨架', () => {
  const THEME = join(dirname(fileURLToPath(import.meta.url)), '..', 'theme', 'hugo');

  test('骨架本身是完整的', () => {
    // 少一个 baseof.html，Hugo 不会报错，它会**渲染出没有 <html> 的碎片**——
    // 页面能打开、内容也在，只是没有样式没有导航。那种失败最难发现。
    for (const f of ['hugo.toml', 'layouts/index.html', 'static/site.css',
      'layouts/_default/baseof.html', 'layouts/_default/list.html',
      'layouts/_default/single.html', 'layouts/partials/stars.html',
      'layouts/partials/pager.html', 'layouts/partials/statuschips.html',
      'layouts/partials/broadcastchips.html']) {
      assert.ok(existsSync(join(THEME, f)), `骨架缺 ${f}`);
    }
  });

  test('**广播出处的角标：生成器写 title，主题认 title**', () => {
    // 两处约定，分在两个文件里，任何一边单独改都不会报错——只会让那一枚角标
    // 悄悄退回成「独占一整行的一个箭头」，也就是这次要修掉的那个样子。
    const css = readFileSync(join(THEME, 'static/site.css'), 'utf-8');
    assert.match(css, /--icon-douban/, '角标上那枚豆瓣标');
    const sel = '.section-broadcast h3 + p > a[href^="http"][title]:only-child';
    assert.ok(css.includes(sel), `CSS 里找不到 ${sel}`);
    // 浮到时间戳那一行。**删掉就会退回占掉一整行**，而没有任何东西会因此变红
    // ——所以这一条盯的是这个属性还在。
    const rule = css.slice(css.indexOf(sel));
    assert.match(rule.slice(0, rule.indexOf('}')), /float:\s*right/,
      '出处角标要浮到时间戳那一行的右端，不能自成一行');
  });

  test('**每一种放了出处的页面，主题都得盖到** —— 首页那五条漏过一次', () => {
    // 漏掉首页不是因为规则难写，是因为**验证的范围跟着预期走了**：量了
    // `broadcast/*.html` 里 3493 枚角标，没量首页。而首页那五条的出处落进了
    // 「首页每节末尾那个『看全部 →』胶囊」那条规则里，被画成了一个跟
    // 「看全部 1344 →」一模一样的按钮——首页还是这个站点第一眼看到的地方。
    //
    // 所以判据从「广播页对不对」换成「**凡是出现出处的小节，样式表都要有一条**」，
    // 由产出目录自己数出来，而不是照着记忆列一遍。
    const out = mkdtempSync(join(tmpdir(), 'doubak-src-'));
    generate({
      canonical: {
        marks: [], subjects: [], longform: [], doulists: [],
        broadcasts: [bc({ text: '随便说说' })],
      },
      outDir: out,
    });

    // 主题里 `<main class="section-{{ .Section | default "home" }}">`，
    // 而 Hugo 的 .Section 是 `content/` 下的第一段路径；顶层页面没有小节。
    const sections = new Set();
    const dir = join(out, 'content');
    for (const rel of readdirSync(dir, { recursive: true }).map(String)) {
      if (!rel.endsWith('.md')) continue;
      if (!readFileSync(join(dir, rel), 'utf-8').includes(`"${SOURCE_LINK_TITLE}"`)) continue;
      const parts = rel.split(/[\\/]/);
      sections.add(parts.length > 1 ? parts[0] : 'home');
    }
    // 反面判据：真扫到了东西，否则这条测试永远绿。
    assert.deepEqual([...sections].sort(), ['broadcast', 'home'],
      '出处出现在哪些小节里，变了就要跟着改样式表');

    const css = readFileSync(join(THEME, 'static/site.css'), 'utf-8');
    for (const sec of sections) {
      assert.ok(
        css.includes(`.section-${sec} h3 + p > a[href^="http"][title]:only-child`),
        `\`content/\` 里有小节 ${sec} 放了出处，样式表却没有对应的角标规则`,
      );
      assert.match(css, new RegExp(`\\.section-${sec} \\{[^}]*--stamp-line`),
        `小节 ${sec} 没给 --stamp-line，角标提不回时间戳那一行`);
    }
  });

  test('**首页「查看全部」胶囊按钮严禁将来源链接错误渲染为按钮**', () => {
    // 那条规则说的是「每节末尾那个看全部」，写的却是「整段只有一个链接的那一段」
    // ——又一次代理。判据用 title，与广播页那边是同一把钥匙，只是从另一侧用。
    const css = readFileSync(join(THEME, 'static/site.css'), 'utf-8');
    for (const m of css.matchAll(/\.section-home p:not\(:has\(img\)\)[^{]*\{/g)) {
      assert.match(m[0], /:not\(\[title\]\)/,
        `这条规则会把出处也当成「看全部」按钮：${m[0].trim()}`);
    }
    // 反面判据：真的有这几条规则在。
    assert.ok([...css.matchAll(/\.section-home p:not\(:has\(img\)\)[^{]*\{/g)].length >= 2,
      '一条「看全部」规则都没扫到，正则大概坏了');
  });

  test('**样式表中严禁包含任何外部引用地址**', () => {
    // 页脚那句「这个页面也不发一个外部请求」管的就是这个。图标全部内联成
    // `data:` URI；哪天有人把它换成 doubanio 上的一张图，页面照样渲染、
    // 照样好看，只是那句话变成了假话——与封面回退那次是同一个形状。
    const css = readFileSync(join(THEME, 'static/site.css'), 'utf-8');
    const bad = [...css.matchAll(/url\(\s*["']?(?!data:)([^"')]+)/g)]
      .map((m) => m[1])
      .filter((u) => /^(https?:)?\/\//.test(u));
    assert.deepEqual(bad, [], '样式表里出现了会发外部请求的地址');
    // 判据本身要能失败：确认真的扫到了 url(…)。
    assert.ok(css.match(/url\(/g).length >= 2, '一个 url() 都没扫到，正则大概坏了');
  });

  test('**凡是数作品条数的地方都用 .RegularPages，不用 .Pages**', () => {
    // `movie/done/` 是 movie 底下的一个子小节，而 Hugo 的 `.Pages` 把子小节也
    // 算进去。实测：换成 `.Pages` 重新构建，「全部」那一片从 **2102 变成 2105**
    // ——多出来的正是 done/doing/wish 三个筛选页自己。
    //
    // 页面照常渲染，Hugo 不报一句警告，只是数字悄悄错掉。而这个站点上的数字
    // 就是它的实质内容。
    //
    // **这条判据原来只盯着两个文件**，于是首页那一行「浏览」漏在外面，
    // 上线时写着「影视 2105 · 书 148 · 游戏 607」，每一项都比真值多出它自己的
    // 筛选页数。所以现在改成扫整个 layouts/：**只要在数页数，就必须是
    // RegularPages**。广播那边数的是「多少个月」，那是子页不是子小节，
    // 所以按文件豁免并注明。
    const dir = join(THEME, 'layouts');
    /** @returns {string[]} */
    const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
      ? walk(join(d, e.name))
      : [join(d, e.name)]));

    const offenders = [];
    for (const f of walk(dir)) {
      const rel = f.slice(dir.length + 1);
      readFileSync(f, 'utf-8').split('\n').forEach((line, i) => {
        // 广播按月归档，`.Pages` 在那儿数的是月份页（子页，不是子小节），是对的。
        if (/douban_count|个月/.test(line)) return;
        if (/\blen\s+\$?[\w.]*\.Pages\b/.test(line)) offenders.push(`${rel}:${i + 1}`);
      });
    }
    assert.deepEqual(
      offenders, [],
      '这些地方在用 .Pages 数页数，而它把 movie/done/ 这类筛选子小节也算了进去',
    );
  });

  test('**仅在广播时间线缩略显示附图** —— 日记正文插图保持原始尺寸', () => {
    // 两者在 Markdown 里长得一模一样（自成一段的 `![](path)`），该有的大小却相反：
    // 日记的插图是文章的一部分，要看得清；广播的附图是一次发九张十八张的随手拍。
    // Markdown 分不出来也不该分——版式是主题的事，所以靠 <main> 上的小节 class 分。
    const base = readFileSync(join(THEME, 'layouts/_default/baseof.html'), 'utf-8');
    assert.match(base, /<main class="section-\{\{\s*\.Section/, '<main> 上要带小节 class');
    const css = readFileSync(join(THEME, 'static/site.css'), 'utf-8');
    assert.match(css, /\.section-broadcast[^{]*img\s*\{[^}]*max-height/,
      '缩略规则必须限定在 .section-broadcast 里');
    // 反面：不许有一条不分小节的全局图片高度上限。
    assert.ok(!/^article img \{[^}]*max-height/m.test(css), '这会把日记的插图也缩了');
  });

  test('**封面浮到左边，时间戳要清浮动，块要收住浮动**', () => {
    // 封面浮左，动作 / 作品名 / 正文就自然流在它右边——豆瓣的广播就是这个形状，
    // 而且一个字的 Markdown 都不用改（用 flex 就得给它们一个共同父元素，
    // 那意味着往正文里塞 HTML，也就意味着 unsafe = true）。
    //
    // 但浮动要收：`h3` 不清的话下一条的时间戳会挤到上一条封面旁边；容器不收的话
    // 最后一条的封面会漏到月份边界外面。两条都是「不写就错、写了看不出」的东西。
    const css = readFileSync(join(THEME, 'static/site.css'), 'utf-8');
    const rule = (re) => {
      const m = re.exec(css);
      assert.ok(m, `CSS 里找不到 ${re}`);
      return m[1];
    };
    assert.match(rule(/a\[href\$="\.html"\] img \{([^}]*)\}/), /float: left/);

    // **封面所在的那个 `<a>` 不许是 inline-block。** 它会自成一个格式化上下文，
    // 把浮动关在链接内部——封面于是只浮到链接左边，而链接前面还站着「玩过」两个字，
    // 页面上成了 `玩过 [封面]作品名`，不是 `[封面] 玩过 作品名`。
    // 同一条规则里的 `line-height: 0` 还会把链接里的作品名压扁。
    //
    // 这一条是真踩到的：加封面时改了 Markdown 的形状，却没想到这条早就写好的
    // 样式会跟着罩上来。float 写对了，看上去却完全没生效。
    assert.ok(
      !/\.section-broadcast [^,{]*p a \{/.test(css),
      'inline-block 那条罩到了封面链接上，浮动会被关在链接里',
    );
    assert.match(css, /p a:not\(\[href\$="\.html"\]\):has\(> img\) \{[^}]*inline-block/);
    assert.ok(
      !/\.section-broadcast [^,{]*p a:not\(\[href\$="\.html"\]\) \{/.test(css),
      'inline-block / line-height: 0 不能罩到广播正文里的普通行内链接上',
    );
    assert.match(rule(/\.section-broadcast \.entry h3 \{([^}]*)\}/), /clear: both/);
    assert.match(
      rule(/\.section-broadcast article,\s*\.section-broadcast \.entry \{([^}]*)\}/),
      /display: flow-root/,
    );
  });

  test('**月与月的分隔要比条与条的更重** —— 层级得看得出来', () => {
    // 原来两者都是同一根 1px 细线：一页 4 个月、上百条广播，读下来分不出自己走到
    // 哪个月了。判据不是「有这条规则」，而是**两者的粗细真的不一样**——
    // 光有规则的话，有人把两处调成一样粗，测试照样绿。
    const css = readFileSync(join(THEME, 'static/site.css'), 'utf-8');
    const px = (re) => {
      const m = re.exec(css);
      assert.ok(m, `CSS 里找不到 ${re}`);
      return Number(/border-top:\s*(\d+)px/.exec(m[1])?.[1] ?? NaN);
    };
    const month = px(/\.section-broadcast \.entry \{([^}]*)\}/);
    const item = px(/\.section-broadcast \.entry h3 \{([^}]*)\}/);
    assert.ok(month > item, `月分隔 ${month}px 不比条分隔 ${item}px 重`);
  });

  test('**封面与附图依据目标链接区分，且禁止被 :only-child 样式规则覆盖**', () => {
    // 两者在 HTML 里都是 `<p>` 里的 `<a><img>`，该有的大小差着一个数量级：
    // 封面 2.6em 贴在一行字旁边，附图 9rem 排成一排。判据是附图链到图片自己
    // （`…/uploads/p1.jpg`），封面链到作品页（`…/movie/1.html`）。
    //
    // 那条「只有一张图就放大到 22rem」必须排掉页面链接：`<p>看过 <a>…</a></p>`
    // 里的 `<a>` **也是 `:only-child`**（文本节点不算兄弟），而两条选择器的
    // 优先级一模一样、后写的赢——后写的恰好是 22rem 那条。不排的话封面会被撑大。
    const css = readFileSync(join(THEME, 'static/site.css'), 'utf-8');
    assert.match(css, /a\[href\$="\.html"\] img\s*\{/, '封面规则该按链接目标限定');
    assert.ok(
      !/a:only-child img/.test(css),
      '「只有一张图」那条没有排掉页面链接，封面会被当成大图放大',
    );
    assert.match(css, /a:only-child:not\(\[href\$="\.html"\]\) img/);
  });

  test('**筛选片上的条数来自各自那一页，不是当前这一页数出来的**', () => {
    // 在模板里数当前页的话，「看过 1336」会随翻页变成「看过 48」。
    // 一个会变的计数比没有计数更糟：它看起来是个事实。
    const chips = readFileSync(join(THEME, 'layouts/partials/statuschips.html'), 'utf-8');
    assert.match(chips, /\.Params\.douban_count/);
    assert.ok(!/len \$paginator/.test(chips));
    const bchips = readFileSync(join(THEME, 'layouts/partials/broadcastchips.html'), 'utf-8');
    assert.match(bchips, /\.Params\.douban_count/);
    assert.ok(!/len \$paginator/.test(bchips));
  });

  test('**样式在 site.css，不内联在模板里**', async () => {
    // 内联的话改一个间距要翻模板，而每加一块界面就现编一套——与扩展那边
    // 收敛前是同一个毛病。
    const base = readFileSync(join(THEME, 'layouts/_default/baseof.html'), 'utf-8');
    assert.match(base, /href="\/site\.css"/);
    assert.ok(!/<style>/.test(base), 'baseof 里不该再有内联样式');
    assert.ok(existsSync(join(THEME, 'static/site.css')));
  });

  test('**「豆备」两个字链到产品页，不是代码仓库**', () => {
    // 一个刚看到这份存档、想知道「这是什么、我也能做一个吗」的人，要的是
    // 产品页；只有想读代码的人才需要 GitHub，那条单独给。
    const base = readFileSync(join(THEME, 'layouts/_default/baseof.html'), 'utf-8');
    const m = /<a href="([^"]+)"[^>]*>豆备 \(Doubak\)<\/a>/.exec(base);
    assert.ok(m, '页脚里找不到「豆备 (Doubak)」这个链接');
    assert.equal(m[1], 'https://doubak.com');
    // 源码的去处也要有，只是分开给。
    assert.match(base, /doubak-site-generator"[^>]*>源码/);
  });

  test('**站名只出现一次，而它就是首页的 `<h1>`**', () => {
    // 原来是页眉一个链接、正文再一个 `<h1>`，同一句话在页面上出现两次。把正文那个
    // 藏起来（`.sr-only`）只解决了眼睛看到的那半边——屏幕阅读器照样连着念两遍。
    // 干脆删掉又会让首页一个 h1 都没有，而外部检索正是这份存档将来被人找到的方式。
    //
    // 一个元素同时干两件事就没有这个矛盾：首页上它是 h1，别处是回首页的链接。
    const base = readFileSync(join(THEME, 'layouts/_default/baseof.html'), 'utf-8');
    assert.match(base, /\{\{ if \.IsHome \}\}\s*<h1 class="home[^"]*">/, '首页的页眉该是 h1');
    assert.match(base, /\{\{ else \}\}\s*<a class="home[^"]*"/, '其余页面该还是链接');

    // **先去掉 Hugo 注释再找标签。** 不去的话，那段解释「这里为什么没有 h1」的
    // 注释本身就带着 `<h1>` 三个字，判据永远为真——一条永远红的判据和一条永远
    // 绿的一样没用，而这条恰好是永远红。
    const home = readFileSync(join(THEME, 'layouts/index.html'), 'utf-8')
      .replace(/\{\{\/\*[\s\S]*?\*\/\}\}/g, '');
    assert.ok(!/<h1/.test(home), '首页正文里不该再有第二个 h1');
    // 藏起来不算数：屏幕阅读器还是会念到它。
    assert.ok(!/sr-only/.test(home), 'sr-only 只是让眼睛看不见，重复仍然在');

    // 样式必须挂在 class 上而不是标签上，否则两种情形会长得不一样。
    const css = readFileSync(join(THEME, 'static/site.css'), 'utf-8');
    assert.match(css, /header\.site \.home \{/);
    assert.match(css, /header\.site \.home a \{ color: inherit/);
  });

  test('**页眉那句站名要把全局 `h1` 设的每一项都盖掉** —— 漏一项就与其余页面不一样', () => {
    // 首页上它是 `<h1>`，其余页面上是 `<a>`，而全局 `h1 { … }` 只作用于前者。
    // 盖不全的话，同一句话在首页与作品页上长得不一样——实测漏掉 `line-height`
    // 与 `letter-spacing` 时，首页页眉里的站名与右边那排导航对不齐。
    //
    // 判据是**从 CSS 里读出这两条规则各自设了哪些属性再比对**，不是写死一张清单：
    // 写死的那种在有人往 `h1 { … }` 里加一项时照样绿。
    const css = readFileSync(join(THEME, 'static/site.css'), 'utf-8');
    const props = (re) => {
      const m = re.exec(css);
      assert.ok(m, `CSS 里找不到规则 ${re}`);
      return new Set([...m[1].matchAll(/([a-z-]+)\s*:/g)].map((x) => x[1]));
    };
    const h1 = props(/(?:^|\n)h1 \{([^}]*)\}/);
    const home = props(/(?:^|\n)header\.site \.home \{([^}]*)\}/);
    const leaked = [...h1].filter((p) => !home.has(p));
    assert.deepEqual(
      leaked, [],
      `全局 h1 设了这些属性而 header.site .home 没有盖住：${leaked.join(', ')}`
      + '——首页页眉那句站名会因此与其余页面长得不一样',
    );
  });

  test('**标签名称禁止使用 Hugo 默认的 `.Title`** —— 避免受遍历顺序影响', () => {
    // Hugo 把分类词大小写合并（`Netflix` 与 `netflix` 归成一个页面，这是对的），
    // 但**显示成哪一种写法取的是它先遇到的那个**，而那取决于页面遍历顺序。
    // 实测：同一份 canonical 连着生成两次，`tags/key.html` 一次是 `Key`、
    // 一次是 `KEY`；标签总目里 `Xbox` / `XBOX` 也在跳。数据一个字节没变，产出却变了。
    //
    // 这不只是难看：样张仓库每次重新生成都会多出一条无意义的 diff，而一份存档的
    // 价值有一半在于「没变的东西看得出没变」。
    //
    // 实测这份档案 712 个标签里有 14 组只差大小写。
    assert.ok(existsSync(join(THEME, 'layouts/partials/termname.html')));
    for (const f of ['layouts/_default/baseof.html', 'layouts/_default/list.html']) {
      const t = readFileSync(join(THEME, f), 'utf-8');
      assert.match(t, /partial "termname\.html"/, `${f} 该用稳定的那个名字`);
    }
    // 那个 partial 不许自己造一种写法出来——只在用户真的用过的几种里挑。
    const p = readFileSync(join(THEME, 'layouts/partials/termname.html'), 'utf-8');
    assert.match(p, /\$variants \| append/, '要从页面上的 tags 里收集实际用过的写法');
    assert.match(p, /sort \(uniq \$variants\)/, '排序取第一个 —— 稳定且不发明写法');
    assert.ok(!/humanize|title\b|upper/.test(p.replace(/\{\{-? ?\/\*[\s\S]*?\*\/ ?-?\}\}/g, '')),
      '不许首字母大写 / 全大写 —— 那是替用户规范化他的标签');
  });

  test('**导航保持固定顺序，且预设之外的小节必须完整保留**', () => {
    // 顺序不按字母序——字母序是「没有想过顺序」的意思，而广播是这份存档里最不可
    // 替代的一条（发布即冻结、可被静默删除），该排第一。
    //
    // 但一张写死的清单如果能让新加的小节从导航上消失，那它迟早会消失掉什么，
    // 而那种失踪没有任何提示。所以 partial 里必须有「把名单外的接在后面」那一段。
    const toml = readFileSync(join(THEME, 'hugo.toml'), 'utf-8');
    const m = /sectionOrder = \[([^\]]*)\]/.exec(toml);
    assert.ok(m, 'hugo.toml 里该有 sectionOrder');
    const order = m[1].split(',').map((x) => x.trim().replace(/'/g, ''));
    assert.deepEqual(order,
      ['broadcast', 'book', 'movie', 'game', 'music', 'drama', 'note', 'review', 'doulist', 'album', 'group']);

    const p = readFileSync(join(THEME, 'layouts/partials/sections.html'), 'utf-8');
    assert.match(p, /if not \(in \$want \.Section\)/, '名单之外的小节要接在后面，不能丢');

    // 两处都得用它：页眉导航与首页那条浏览条。少一处就会与另一处对不上，
    // 而「同一份东西在两个地方顺序不一样」比顺序不对更难发现。
    for (const f of ['layouts/_default/baseof.html', 'layouts/index.html']) {
      const t = readFileSync(join(THEME, f), 'utf-8');
      assert.match(t, /partial "sections\.html"/, `${f} 该用排好序的那份`);
      assert.ok(!/\.Site\.Sections\.ByTitle/.test(t), `${f} 还在用字母序`);
    }
  });

  test('**`.section-*` 选择器后严禁紧接 `main`** —— 避免错误选择深层嵌套元素', () => {
    // `section-home` / `section-broadcast` 这些类挂在 `<main>` 自己身上
    // （`<main class="section-{{ .Section }}">`），所以 `.section-home main ul`
    // 要求的是「main 里面还有一个 main」——永远匹配不上。
    //
    // **而 CSS 匹配不上不会报错**：整段样式静悄悄地不生效，页面照常渲染，只是长得
    // 完全不对。实测就是这么发生的：首页那 105 张封面全部按原图大小铺下来，
    // 一行一张，而所有测试都是绿的。
    const css = readFileSync(join(THEME_DIR, 'static/site.css'), 'utf-8')
      .replace(/\/\*[\s\S]*?\*\//g, ' ');
    const dead = [...css.matchAll(/\.section-[\w-]+\s+main\b[^{,]*/g)].map((m) => m[0].trim());
    assert.deepEqual(dead, [], '这些选择器永远匹配不上');
  });

  test('**页脚必须保留「与豆瓣无关」免责声明**', () => {
    // 配色像豆瓣是有意的（这是你自己的豆瓣存档），但长得像和冒充是两回事，
    // 而这一句就是两者之间的线。
    const base = readFileSync(join(THEME, 'layouts/_default/baseof.html'), 'utf-8');
    assert.match(base, /与豆瓣网无关/);
  });

  test('**没有评分就不画星** —— 五颗空星看起来像打了 0 分', () => {
    // 实测 37% 的电影标记本来就没有评分，那是真实状态不是缺失。
    const stars = readFileSync(join(THEME, 'layouts/partials/stars.html'), 'utf-8');
    assert.match(stars, /\{\{ with \. \}\}/, '要用 with 把「没有评分」整段跳过');
  });

  test('**模板骨架中严禁包含预设 content/** 目录', () => {
    // 有的话会盖掉刚生成的那 3098 个页面，而产出目录看起来完全正常。
    assert.ok(!existsSync(join(THEME, 'content')), '骨架不该带 content/');
  });

  test('拷进产出目录，且不碰 content/', () => {
    const out = mkdtempSync(join(tmpdir(), 'doubak-theme-'));
    const canonical = { marks: [], subjects: [], longform: [], broadcasts: [] };
    const r = generate({ canonical, outDir: out, themeDir: THEME });
    assert.ok(existsSync(join(out, 'hugo.toml')));
    assert.ok(existsSync(join(out, 'layouts/_default/baseof.html')));
    assert.ok(existsSync(join(out, 'content/_index.md')), '首页应当还在');
    assert.equal(r.theme, THEME);
  });

  test('**未指定 themeDir 时，产出目录严禁包含任何 Hugo 专属文件**', () => {
    // Markdown 才是这个工具的产物，HTML 只是它的一个消费者。有人要把 content/
    // 塞进 Astro / Eleventy / Jekyll，那时候多出一个 hugo.toml 不只是碍事——
    // Hugo 之外的 SSG 见到它多半会当成待渲染的内容文件。
    const out = mkdtempSync(join(tmpdir(), 'doubak-notheme-'));
    const r = generate({
      canonical: {
        marks: [mark()], subjects: [subject()], longform: [], broadcasts: [],
      },
      outDir: out,
    });
    assert.equal(r.theme, null);
    // 搜索索引也在里面——它是从 canonical 派生的**数据**，任何 SSG 都能用，
    // 所以不带骨架时照样产出。
    assert.deepEqual(readdirSync(out).sort(), ['content', 'site-profile.json', 'static']);
    const all = readdirSync(out, { recursive: true }).map(String);
    for (const f of all) {
      assert.ok(!/hugo|layouts|\.html$/i.test(f), `产出里混进了 Hugo 专属的 ${f}`);
    }
    assert.ok(all.includes(join('static', 'search-index.js')), '索引该在 static/ 里');
  });

  test('**索引是 .js 不是 .json** —— file:// 下 fetch 会被拦', () => {
    // 用 .json + fetch 的话，站点在 http 下能搜、双击打开就废。而「双击
    // index.html 就能看」是这个项目已经守住的性质，不该为搜索破掉。
    const out = mkdtempSync(join(tmpdir(), 'doubak-search-'));
    generate({ canonical: { marks: [mark()], subjects: [subject()], longform: [], broadcasts: [] }, outDir: out });
    const js = readFileSync(join(out, 'static/search-index.js'), 'utf-8');
    assert.match(js, /^window\.DOUBAK_SEARCH=/m, '要挂成全局变量，script 标签才用得上');
    assert.ok(!existsSync(join(out, 'static/search-index.json')));
    // 内容得能被 JSON 解出来（去掉赋值和注释）。
    const rows = JSON.parse(js.slice(js.indexOf('=') + 1, js.lastIndexOf(';')));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].u, 'movie/36838707', '路径不带扩展名——那是 SSG 的决定，不是索引的');
  });

  test('front matter 里除了三个通用键，全部带 douban_ 前缀', () => {
    // 前缀是为了不撞上主题自己的约定。撞上了不会报错——主题会拿我们的值
    // 去做它自己的事，页面看起来正常而内容是错的。
    const [pm] = project({ marks: [mark()], subjects: [subject()] }).marks;
    const keys = [...markPage(pm).matchAll(/^([a-z_]+):/gm)].map((m) => m[1]);
    const strays = keys.filter((k) => !k.startsWith('douban_') && !['title', 'date', 'tags'].includes(k));
    assert.deepEqual(strays, [], `这些键既不通用也没前缀：${strays.join(' ')}`);
  });

  test('**模板里引用的 front matter 键，生成器真的会写**', () => {
    // 这两边是靠字符串对上的，拼错一个字不会报错——Hugo 对不存在的 .Params.x
    // 返回空值，页面照样渲染，只是那一块永远是空的。
    const used = new Set();
    for (const f of readdirSync(join(THEME, 'layouts'), { recursive: true })) {
      const p = join(THEME, 'layouts', String(f));
      if (!String(f).endsWith('.html')) continue;
      for (const m of readFileSync(p, 'utf-8').matchAll(/\.Params\.(douban_\w+)/g)) used.add(m[1]);
    }
    assert.ok(used.size > 5, '没从模板里扫到几个键，扫描本身可能坏了');

    const [pm] = project({ marks: [mark()], subjects: [subject()] }).marks;
    const emitted = new Set([
      ...markPage(pm).matchAll(/^(douban_\w+):/gm),
      ...broadcastMonthPage('2021-11', [{
        postedAtRaw: '2021-11-02 10:00:00', text: 'x', images: [], action: null, target: null,
      }]).matchAll(/^(douban_\w+):/gm),
      ...broadcastFilterPage('replied', '有回复', 1).matchAll(/^(douban_\w+):/gm),
      // 字段要给全（哪怕是 null）。`undefined` 是**故意**不写出来的，
      // 所以一个偷懒的 fixture 会让这条测试去告生成器的状。
      ...longformPage({ kind: 'note', id: '1', url: null, title: 't', body: 'b',
        publishedAt: null, publishedAtRaw: null, location: null, rating: null,
        subjectUrl: null, revisionCount: 1, lastSeenAt: 'x' }).matchAll(/^(douban_\w+):/gm),
      ...doulistPage({ id: '1', url: null, title: 't', description: null, visibility: 'public',
        ownership: 'created', revisionCount: 1, lastSeenAt: 'x', items: [] })
        .matchAll(/^(douban_\w+):/gm),
      ...albumPage({ id: '1', url: null, title: 't', desc: null, createdAt: null, createdAtRaw: '2020-01-01',
        updatedAt: null, updatedAtRaw: null, claimedCount: null, coverPhotoId: null, privacy: 'public',
        photos: [], revisionCount: 1, lastSeenAt: 'x' }).matchAll(/^(douban_\w+):/gm),
      ...groupTopicPage({ id: '1', url: null, title: 't', body: 'b', publishedAt: null, publishedAtRaw: '2020-01-01',
        groupId: 'g1', groupName: 'gn', groupUrl: null, images: [], revisionCount: 1, lastSeenAt: 'x' })
        .matchAll(/^(douban_\w+):/gm),
      ...groupJoinsPage([{ id: '1', url: null, name: 'g', role: 'member', memberCount: 10, iconUrl: null,
        revisionCount: 1, lastSeenAt: 'x' }]).matchAll(/^(douban_\w+):/gm),
    ].map((m) => m[1]));

    const missing = [...used].filter((k) => !emitted.has(k));
    assert.deepEqual(missing, [], `模板引用了生成器不写的键：${missing.join(' ')}`);
  });

  test('**严禁在 `:has()` 伪类中嵌套 `:has()`** —— 避免导致整个选择器静默失效', () => {
    // 规范禁止 `:has()` 嵌套，浏览器的做法是把**整条选择器**当成非法的扔掉。
    // CSS 没有语法错误这一说，扔掉的时候不出声，于是这条规则就当从来没写过。
    //
    // 实测踩到的样子：首页那个「看全部 N →」的 clear 写成
    // `p:has(> a:only-child:not(:has(img)))` 被整条丢掉，而紧挨着的按钮外观写的是
    // `p > a…:not(:has(img))`（`:has()` 套在 `:not()` 里合法）照常生效——
    // 页面上于是有一个**长得完全对、位置却错了**的按钮，贴在浮动封面右边。
    // 「样式坏了」通常表现为难看，这一种表现为好看但不对，更不容易被当成 bug。
    //
    // 扫的是全部主题 CSS，不是出过事的那一行：这个坑的代价是「写了等于没写」，
    // 而下一次写它的人不会知道自己踩了。
    const files = readdirSync(join(THEME_DIR, 'static')).filter((f) => f.endsWith('.css'));
    assert.ok(files.length, '一个 CSS 文件都没扫到，扫描本身坏了');

    /** 取出每条规则的选择器文本：先去注释，再切 `{` 之前的部分。 */
    const selectors = (css) => css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('}')
      .flatMap((chunk) => (chunk.includes('{') ? [chunk.slice(0, chunk.indexOf('{'))] : []))
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith('@'));

    /** 从每个 `:has(` 起数括号配对，看它自己的参数里有没有第二个 `:has(`。 */
    const nested = (sel) => {
      for (let i = sel.indexOf(':has('); i >= 0; i = sel.indexOf(':has(', i + 1)) {
        let depth = 0;
        for (let j = i + 4; j < sel.length; j += 1) {
          if (sel[j] === '(') depth += 1;
          else if (sel[j] === ')') { depth -= 1; if (depth === 0) break; }
          else if (depth > 0 && sel.startsWith(':has(', j)) return true;
        }
      }
      return false;
    };

    // 反面判据：这个扫描器本身得真能认出嵌套，否则它永远绿。
    assert.ok(nested('p:has(> a:not(:has(img)))'), '扫描器认不出嵌套的 :has()');
    assert.ok(!nested('p:not(:has(img)):has(> a:only-child)'), '并列的两个 :has() 是合法的');

    const bad = [];
    for (const f of files) {
      for (const sel of selectors(readFileSync(join(THEME_DIR, 'static', f), 'utf-8'))) {
        if (nested(sel)) bad.push(`${f}: ${sel}`);
      }
    }
    assert.deepEqual(bad, [], `这些选择器里 :has() 套了 :has()，浏览器会整条丢掉：\n${bad.join('\n')}`);
  });

  test('**「看全部」的清浮动与外观共用同一个 `p` 判据** —— 免得只坏一半', () => {
    // 上一条测的是「不许嵌套」，这一条测的是那次踩坑的另一半：两条规则各自挑
    // 那个 `<p>`，其中一条非法被丢掉，另一条照常生效，坏法就只露出一半。
    // 共用同一段判据之后，它要么两条一起中、要么两条一起不中——不会再出现
    // 「药丸有了，clear 没了」这种看起来只是缩进不对、其实是选择器整条没生效的样子。
    const css = readFileSync(join(THEME_DIR, 'static/site.css'), 'utf-8');
    const SHARED = '.section-home p:not(:has(img))';
    // 链接那一半也要共用：`:not([title])` 排掉广播出处，`[href$="/index.html"]:not([href^="http"])`
    // 排掉广播正文里恰好作为唯一子元素的普通行内链接（CSS :only-child 忽略文本节点），
    // 漏在一条上就又是「只坏一半」。
    const LINK = 'a[href$="/index.html"]:not([href^="http"]):only-child:not([title])';
    for (const sel of [`${SHARED}:has(> ${LINK})`, `${SHARED} > ${LINK}`]) {
      assert.ok(css.includes(sel), `CSS 里找不到 ${sel}`);
    }

    // 清了浮动之后，元素上边缘落在浮动的**外边距**下沿——自己的 margin-top 就用不上了。
    // 所以「按钮离上面多远」在广播那一节由封面的下边距说了算，在其余各节由按钮的
    // 上边距说了算。两个值必须相等，否则同一个按钮在首页上下会有两种间距。
    const decl = (re) => {
      const m = re.exec(css);
      assert.ok(m, `CSS 里找不到 ${re}`);
      return m[1];
    };
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const button = /margin-top:\s*var\((--s\d)\)/
      .exec(decl(new RegExp(`${esc(`${SHARED}:has(> ${LINK})`)} \\{([^}]*)\\}`)));
    const cover = /margin:[^;]*?var\((--s\d)\) 0;/
      .exec(decl(/\.section-home p > a\[href\$="\.html"\] > img \{([^}]*)\}/));
    assert.ok(button, '按钮没写死上边距，它会跟着上一个元素（ul / p / h3 各不相同）变');
    assert.ok(cover, '预览封面的下边距不是一个间距变量');
    assert.equal(
      cover[1], button[1],
      `清浮动后按钮离封面 ${cover[1]}，离其余元素 ${button[1]}——同一个按钮两种间距`,
    );
  });
});

describe('用户写的字必须原样呈现', () => {
  // 这一组是拿真的 Hugo 量出来的，不是照 CommonMark 规范推的。
  // 实测那份档案 2831 段自撰文本里有 62 段会被 Markdown 悄悄改写。

  test('**颜文字严禁被错误解析为斜体 Markdown 语法**', () => {
    // `_(:з」∠)_` 被渲染成 <em>(:з」∠)</em>，下划线连同语气一起没了。
    // 这是中文互联网最常见的那个颜文字，而它恰好长得像 Markdown 的强调。
    assert.equal(plainText('_(:з」∠)_'), '\\_(:з」∠)\\_');
    assert.equal(plainText('(*/ ω \\*)'), '(\\*/ ω \\\\\\*)');
  });

  test('**尖括号中的文本内容必须完整保留**', () => {
    // `From <May December>` 在页面上只剩 `From ` —— goldmark 当 <May December>
    // 是裸 HTML 直接丢掉。这一类最严重：页面上什么都不剩，看不出这儿本来有字。
    assert.equal(plainText('From <May December>'), 'From &lt;May December&gt;');
  });

  test('反斜杠先转，否则会把后加的反斜杠又转一遍', () => {
    assert.equal(plainText('C:\\path'), 'C:\\\\path');
  });

  test('块首记号只在行首转义 —— `a-b` 不该被动', () => {
    assert.equal(plainText('a-b 正常'), 'a-b 正常');
    assert.equal(plainText('- 列表'), '\\- 列表');
    assert.equal(plainText('第一行\n- 第二行'), '第一行\n\\- 第二行');
  });

  test('**长文正文里的 `- ` 是解析器写的结构，不转义**', () => {
    // 那个连字符不是用户敲的，是解析器从页面上的 `<ul><li>` 转出来的（与它插进去的
    // `![](url)` 同一回事）。转义掉的话，用户那份点列表在页面上变成五行字面的
    // `- xxx`——实测那篇讲绑定手机号的日记就是这样。
    assert.equal(
      plainText('前一段：\n- ck=JBf5\n- area_code=+86', { preserveListMarkers: true }),
      // 记号免转，**行内的下划线照常转**（`\_` 渲染出来还是 `_`）。
      '前一段：\n- ck=JBf5\n- area\\_code=+86',
    );
    // **这一行剩下的字照常转义**，记号免转不等于整行免转。
    assert.equal(
      plainText('- _(:з」∠)_ 与 <tag>', { preserveListMarkers: true }),
      '- \\_(:з」∠)\\_ 与 &lt;tag&gt;',
    );
  });

  test('**广播与短评里的 `- ` 照常转义** —— 那是用户自己敲的', () => {
    // 豆瓣的广播是纯文本，没有 `<ul>` 这回事，所以那儿的连字符就是五个字面字符。
    // 开关默认关着，只有长文正文那一条路径打开它。
    assert.equal(plainText('- ck=JBf5'), '\\- ck=JBf5');
  });

  test('**有序列表转义的是点，不是数字**', () => {
    // CommonMark 不允许转义数字：`\\1.` 会原样渲染成一个反斜杠加 1。
    // 实测确认过——这是唯一一条推错了、被 Hugo 纠正过来的规则。
    assert.equal(plainText('1. one'), '1\\. one');
  });

  test('三条正文路径都转义了', () => {
    const [pm] = project({
      marks: [mark({ revisions: [rev({ comment: '_(:з」∠)_' }, 'x')] })], subjects: [subject()],
    }).marks;
    assert.match(markPage(pm), /\\_\(:з」∠\)\\_/);

    assert.match(broadcastMonthPage('2021-11', [{
      postedAtRaw: '2021-11-02 10:00:00', text: 'From <May December>',
      images: [], action: null, target: null,
    }]), /From &lt;May December&gt;/);
  });

  test('**长文正文中解析器生成的图片标记严禁被转义**', () => {
    // 正文混着两种东西：用户写的字，和解析器插进去的 ![](url)。
    // 一起转义的话，图就变成一行字面文本了。
    const [p] = project({ longform: [{
      kind: 'note', upstream_id: '1', url: null,
      revisions: [{
        parser_version: 'p/1', first_observed_at: 'x', last_observed_at: 'x',
        fields: {
          title: 't', published_at: null,
          body: '_颜文字_\n\n![](https://img1.doubanio.com/x/a.jpg)\n\n后面 <tag> 的字',
        },
        digests: {}, observations: [],
      }],
    }] }).longform;
    const text = longformPage(p, { images: { 'https://img1.doubanio.com/x/a.jpg': '/uploads/a.jpg' } });
    assert.match(text, /!\[\]\(\/uploads\/a\.jpg\)/, '图片标记被转义了');
    assert.match(text, /\\_颜文字\\_/);
    assert.match(text, /&lt;tag&gt;/);
  });
});

/**
 * 页脚那行「这个站点的源码」。
 *
 * 页脚本来就有一个「源码」，指的是**生成器**——那对谁都成立。这一行说的是
 * **这一份站点自己**的仓库，每个人各不相同，所以它是个收 URL 的参数，
 * 而不是一个 `--sample` 开关。
 *
 * **要守的方向是「不给就不出」。** 反过来（给了会出）出错时是显眼的：页脚少一行，
 * 想加的人立刻发现。而默认写错是**静默**的：别人的站点页脚挂上一个不属于他的
 * 仓库，链接看着挺正常，点进去才知道不是自己的——而他多半不会点。
 */
/**
 * 动作句里的链接：指本地，还是指豆瓣，还是不给链接。
 *
 * **判据不是「本地有没有」，是「这一类东西我们收不收」** —— 混起来就会违反那条
 * 写了三遍的规矩（作品名接不回本地时绝不回退到豆瓣 URL）：
 *
 *   收的（作品 / 豆列 / 长文）    本地有 → 站内链接；本地没有 → **不给链接**
 *   不收的（相册 / 小组 / 影人）  → 豆瓣链接（主题给 ↗ 角标）
 *
 * 第一行是内容：作品是这份存档要替代豆瓣的东西，接不回来说明档案缺了它，给个
 * 站外链接等于把「缺了」粉饰成「在那边」。第二行不是内容：作品相册里的照片明确
 * 不在范围内（routes.js 的 UNSUPPORTED_ROUTES），这份存档从没声称收过它们。
 */
describe('动作句里的链接指到哪儿', () => {
  const withParts = (parts, canon = {}) => project({
    marks: [], subjects: [], longform: [], doulists: [], broadcasts: [
      bc({ action: parts.map((x) => x.text).join(''), action_parts: parts }),
    ],
    ...canon,
  }).broadcasts[0];

  const subj = (medium, id) => ({
    canonical_version: 'c', medium, id, url: null, upstream_deleted: false, revisions: [rev({}, 'x')],
  });


  /**
   * 那条豆瓣永久链接**跨抓取要稳定**。
   *
   * 实测 3440 条广播，`data-status-url` 有 2834 条跨捕获变过，两个轴都不是内容：
   * 追踪参数 `?_spm_id=…`（base64 解开就是 uid），以及 `/people/mewcatcher/` 与
   * `/people/82160871/` 两种写法。两个都归一化之后 0/3440 再变。
   *
   * 不处理的话每次重新生成都会无缘无故改写 2827 条链接 —— 而这个项目靠读 diff
   * 确认「只改了该改的」，那种噪音会把真改动埋掉。
   */
  test('**出处链接跨抓取要稳定** —— 追踪参数与用户名两种写法都归一化', () => {
    const one = (url, account) => project({
      broadcasts: [{ ...bc({ action: '想看' }), url, account }],
    }).broadcasts[0].url;

    const want = 'https://www.douban.com/people/82160871/status/4088086916/';
    assert.equal(one('https://www.douban.com/people/mewcatcher/status/4088086916/?_spm_id=ODIxNjA4NzE',
      { user_id: '82160871' }), want, '追踪参数要去掉');
    assert.equal(one('https://www.douban.com/people/mewcatcher/status/4088086916/',
      { user_id: '82160871' }), want, '用户名要换成数字 uid —— 用户名会改');
    assert.equal(one('https://www.douban.com/people/82160871/status/4088086916/',
      { user_id: '82160871' }), want, '本来就是数字的不动');
  });

  test('未能获取 uid 时仅过滤查询参数，保持原始路径不变', () => {
    const u = project({ broadcasts: [{ ...bc({ action: '想看' }),
      url: 'https://www.douban.com/people/mewcatcher/status/1/?_spm_id=x', account: null }] }).broadcasts[0].url;
    assert.equal(u, 'https://www.douban.com/people/mewcatcher/status/1/');
  });

  test('**收的那一类，本地有 → 站内链接（写文件路径，不写 URL 方案）**', () => {
    const b = withParts(
      [{ text: '上传了1张照片到 ' }, { text: '寂静之人', url: 'https://www.douban.com/game/30246116/' }],
      { subjects: [subj('game', '30246116')] },
    );
    assert.deepEqual(b.actionParts[1], { text: '寂静之人', href: 'game/30246116.md' });
    assert.match(broadcastMonthPage('2021-11', [b]), /\[寂静之人\]\(\.\.\/game\/30246116\.md\)/);
  });

  test('**收的那一类，本地没有 → 不给链接，也不回退到豆瓣**', () => {
    // 这是那条写了三遍的规矩。给个站外链接等于把「档案里缺了这个作品」
    // 粉饰成「它在豆瓣那边」。
    const b = withParts([
      { text: '想看 ' }, { text: '某片', url: 'https://movie.douban.com/subject/999999/' },
    ]);
    assert.deepEqual(b.actionParts[1], { text: '某片' });
    const page = broadcastMonthPage('2021-11', [b]);
    assert.ok(!/douban\.com/.test(bodyAfterHeading(page)), '接不回本地的作品名不许链到豆瓣');
    assert.match(page, /想看 某片/);
  });

  test('**不收的那一类 → 链到豆瓣**（相册、小组、影人、榜单、短链）', () => {
    for (const url of [
      // **作品的 URL 是这两个的前缀** —— 不钉结尾的话它们会被认成作品，
      // 于是走「收的那一类」，本地没有就不给链接，链接静默消失。
      'https://www.douban.com/game/30246116/photos/',
      'https://movie.douban.com/subject/26805209/discussion/615303804/',
      'https://www.douban.com/group/GirlGamers/',
      'https://movie.douban.com/celebrity/1044707/',
      'https://www.douban.com/board/1000407/?icn=status_board&cate=',
      'https://douc.cc/16nLhb',
    ]) {
      const b = withParts([{ text: '看 ' }, { text: '那个', url }]);
      assert.deepEqual(b.actionParts[1], { text: '那个', href: url, external: true },
        `${url} 该指出去 —— 这一类我们本来就不收`);
    }
  });

  test('豆列与长文：本地有就接回本地那一页', () => {
    const dl = { canonical_version: 'c', identity_layer: 'upstream_id', upstream_id: '45473911',
      account: {}, ownership: 'own', owner: {}, url: null, revisions: [rev({ title: '游戏购买小账本' }, 'x')] };
    const b = withParts(
      [{ text: '收藏游戏到豆列 ' }, { text: '游戏购买小账本', url: 'https://www.douban.com/doulist/45473911/' }],
      { doulists: [dl] },
    );
    assert.deepEqual(b.actionParts[1], { text: '游戏购买小账本', href: 'doulist/45473911.md' });
  });

  test('相册与小组：本地有就接回本地那一页', () => {
    const alb = { canonical_version: 'c', identity_layer: 'upstream_id', upstream_id: '1687595221',
      account: {}, url: null, revisions: [rev({ title: '我的相册' }, 'x')] };
    const topic = { canonical_version: 'c', identity_layer: 'upstream_id', upstream_id: '615303804',
      account: {}, url: null, revisions: [rev({ title: '讨论话题' }, 'x')] };
    const bAlb = withParts(
      [{ text: '更新了相册 ' }, { text: '我的相册', url: 'https://www.douban.com/photos/album/1687595221/' }],
      { albums: [alb] },
    );
    assert.deepEqual(bAlb.actionParts[1], { text: '我的相册', href: 'album/1687595221.md' });

    const bTopic = withParts(
      [{ text: '在小组发表了 ' }, { text: '讨论话题', url: 'https://www.douban.com/group/topic/615303804/' }],
      { group_topics: [topic] },
    );
    assert.deepEqual(bTopic.actionParts[1], { text: '讨论话题', href: 'group/615303804.md' });
  });

  test('**文本两端空白字符严禁纳入超链接范围** —— 避免下划线样式溢出', () => {
    const b = withParts([{ text: '收藏到 ' }, { text: ' 名字 ', url: 'https://douc.cc/x' }]);
    const md = broadcastMonthPage('2021-11', [b]);
    assert.match(md, / \[名字\]\(https:\/\/douc\.cc\/x\) /);
  });

  test('没有分段时照旧渲染整句', () => {
    const b = project({ broadcasts: [bc({ action: '想看' })] }).broadcasts[0];
    assert.equal(b.actionParts, null);
    assert.match(broadcastMonthPage('2021-11', [b]), /^想看$/m);
  });

  test('**每一段的文字都要转义** —— 它是豆瓣给的字', () => {
    // 实测有 6 个标题带方括号（Fate/stay night [Heaven\'s Feel]）、5 个带下划线。
    const b = withParts([{ text: '想看 ' }, { text: 'SAC_2045', url: 'https://douc.cc/x' }]);
    assert.match(broadcastMonthPage('2021-11', [b]), /\[SAC\\_2045\]/);
  });
});

describe('页脚：这个站点自己的源码', () => {
  const themeDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'theme', 'hugo');
  /** 最小的 canonical —— 这几条测试看的是 hugo.toml，不是内容。 */
  const empty = () => ({ marks: [], subjects: [], longform: [], broadcasts: [], doulists: [] });
  const build = (opts) => {
    const out = mkdtempSync(join(tmpdir(), 'doubak-srcrepo-'));
    generate({ canonical: empty(), outDir: out, themeDir, ...opts });
    return readFileSync(join(out, 'hugo.toml'), 'utf-8');
  };

  test('**未指定时完全不输出** —— 默认严禁输出样例仓库地址', () => {
    const toml = build({});
    assert.ok(!/sourceRepo/.test(toml), `默认不该写 sourceRepo：\n${toml}`);
    assert.ok(!/doubak-site-generator-sample/.test(toml),
      '默认把我们的仓库写进别人的站点，是这条功能唯一会静默出错的方向');
  });

  test('传了就写进 [params]，而且 TOML 还是合法的', () => {
    const toml = build({ sourceRepo: 'https://github.com/someone/my-douban-archive' });
    assert.match(toml, /sourceRepo = "https:\/\/github\.com\/someone\/my-douban-archive"/);
    // **必须在 [params] 里面，不能在文件末尾另开一个表** —— TOML 不允许同一个表
    // 出现两次，而「追加到末尾」会落进 [params.mediumNames] 里，静默变成另一个键。
    // **判据是「在下一个子表之前」，不是「在 [params] 之后」。**
    //
    // 第一版找的是下一个顶格的表，而 `[params.mediumNames]` 是缩进的——于是
    // 「段尾」永远是文件末尾，那条断言**不可能失败**。变异验过：把插入改成追加到
    // 文件末尾，全绿。而追加的后果恰恰是最糟的那种：sourceRepo 落进
    // [params.mediumNames]，静默变成 params.mediumNames.sourceRepo，
    // TOML 合法、Hugo 不报错、页脚那一行不出现。
    const params = toml.indexOf('\n[params]\n');
    const sub = toml.indexOf('[params.', params + 2);
    const end = sub < 0 ? toml.length : sub;
    const at = toml.indexOf('sourceRepo');
    assert.ok(params >= 0 && at > params && at < end,
      `sourceRepo 必须在 [params] 之后、第一个 [params.*] 子表之前`
      + `（params@${params} sourceRepo@${at} 子表@${sub}）`);
  });

  test('URL 是转义过的，不是拼进去的', () => {
    // 仓库地址里出现引号的可能性很低，但「低」不是判据——拼字符串进配置文件
    // 是注入，而这份配置随后会被 Hugo 执行。
    const toml = build({ sourceRepo: 'https://example.com/a"b' });
    assert.match(toml, /sourceRepo = "https:\/\/example\.com\/a\\"b"/);
  });

  test('模板里那一行是 `with`，不是无条件输出', () => {
    // 没有这个的话，不传参数时页脚会出现一个 href 为空的链接——比多一行更糟，
    // 因为它点得动而且什么都不做。
    const tpl = readFileSync(join(themeDir, 'layouts', '_default', 'baseof.html'), 'utf-8');
    // `{{- with` 也算（那个减号是收空白用的，收了页脚每页就只多一行而不是四行）。
    assert.match(tpl, /\{\{-? with \.Site\.Params\.sourceRepo \}\}/);
    assert.ok(!/doubak-site-generator-sample/.test(tpl),
      '样张仓库的地址不许出现在模板里 —— 它是参数，不是默认值');
  });
});

/**
 * 豆瓣上不公开的日记，页面上要说出来。
 *
 * 起因是一篇真实的日记：《想看的被河蟹的电影》在豆瓣上被锁成「仅自己可见」，
 * 页面上豆瓣自己写着「含有违规或引发不良讨论的内容……请勿发布同类信息」，而
 * 生成出来的页面**一个字都没提**——正文照登，看着像什么都没发生过。一份为
 * 「留住豆瓣拿掉的东西」而存在的存档，把「豆瓣把它拿下了」这件事漏掉了。
 */
describe('日记可见性状态写入页面', () => {
  const note = (over) => ({
    kind: 'note', id: '1', url: 'https://www.douban.com/note/1/', title: '标题',
    body: '正文', publishedAt: null, publishedAtRaw: null, location: null,
    rating: null, subjectUrl: null, revisionCount: 1, lastSeenAt: null, ...over,
  });

  test('**被平台锁定的内容：明确标注并如实引用平台封禁提示**', () => {
    const t = longformPage(note({
      visibility: 'private', restrictedBy: 'platform',
      restrictionNotice: '含有违规或引发不良讨论的内容，内容仅自己可见，请勿发布同类信息',
    }));
    assert.match(t, /被豆瓣锁成了「仅自己可见」/);
    assert.match(t, /含有违规或引发不良讨论的内容，内容仅自己可见，请勿发布同类信息/);
    // 正文照旧在，两件事不互相顶替。
    assert.match(t, /正文/);
  });

  test('**封禁说明写入正文而非仅记录于 front matter**', () => {
    // 「Markdown 是产品，HTML 只是它的一个消费者」——只写 front matter 的话，
    // 这件事在纯 Markdown 那棵树里根本不存在，换个主题就没了。而这不是版式，是内容。
    const t = longformPage(note({ visibility: 'private', restrictedBy: 'platform', restrictionNotice: '某某理由' }));
    const body = t.slice(t.indexOf('---', 3) + 3);
    assert.match(body, /某某理由/, 'front matter 之外一个字都没有');
  });

  test('作者自行设为仅自己可见：如实标注，不做主观推测', () => {
    const t = longformPage(note({ visibility: 'private', restrictedBy: 'author' }));
    assert.match(t, /设成了「仅自己可见」/);
    assert.doesNotMatch(t, /被豆瓣锁/);
  });

  test('**公开内容不添加任何额外状态标注**', () => {
    const t = longformPage(note({ visibility: 'public' }));
    assert.doesNotMatch(t, /仅自己可见/);
  });

  test('**状态不确定时不添加标注** —— 避免在页面呈现猜测性描述', () => {
    // 它照样会出现在部署预演里（那一步的判据是「不是 public 就点名」），
    // 但页面上不能替豆瓣或替用户说一句我们并不知道的话。
    for (const v of ['unknown', null, undefined]) {
      assert.doesNotMatch(longformPage(note({ visibility: v })), /仅自己可见/);
    }
  });

  test('**平台封禁提示文本必须转义**', () => {
    const t = longformPage(note({
      visibility: 'private', restrictedBy: 'platform', restrictionNotice: '含有*违规*内容_见_下',
    }));
    assert.match(t, /\\\*违规\\\*/, '星号没转义，会变成斜体');
    assert.match(t, /\\_见\\_/, '下划线没转义');
  });

  test('平台锁定但未提供原因时，不产生空白文案', () => {
    const t = longformPage(note({ visibility: 'private', restrictedBy: 'platform', restrictionNotice: null }));
    assert.match(t, /豆瓣没有给出理由/);
  });

  test('front matter 完整包含两个隐私字段 —— 供主题排版与部署校验读取', () => {
    const t = longformPage(note({ visibility: 'private', restrictedBy: 'author' }));
    assert.match(t, /^douban_visibility: private$/m);
    assert.match(t, /^douban_restricted_by: author$/m);
  });
});

describe('相册与小组页面生成', () => {
  test('相册页包含 front matter、描述与照片链接', () => {
    const page = albumPage({
      id: '12345',
      url: 'https://www.douban.com/photos/album/12345/',
      title: '旅行记录',
      desc: '在京都拍的照片',
      createdAtRaw: '2023-04-01 10:00:00',
      privacy: 'public',
      revisionCount: 1,
      lastSeenAt: '2026-10-11T12:00:00Z',
      photos: [
        { id: 'p1', imageUrl: 'https://img.doubanio.com/large/p1.jpg', caption: '金阁寺' },
      ],
    }, {
      images: { 'https://img.doubanio.com/large/p1.jpg': 'static/p1.jpg' },
    });
    assert.match(page, /^title: "旅行记录"$/m);
    assert.match(page, /^douban_kind: album$/m);
    assert.match(page, /^douban_photo_count: 1$/m);
    assert.match(page, /在京都拍的照片/);
    assert.match(page, /static\/p1\.jpg/);
    assert.match(page, /\*金阁寺\*/);
  });

  test('相册多照片流渲染：跨页合并后的相册（36 张照片）在页面中完整有序输出', () => {
    // 模拟 2 页各 18 张合并后的 36 张照片相册
    const photos = Array.from({ length: 36 }, (_, i) => ({
      id: `photo_${i + 1}`,
      url: `https://www.douban.com/photos/photo/photo_${i + 1}/`,
      imageUrl: `https://img.doubanio.com/large/p${i + 1}.jpg`,
      thumbnailUrl: `https://img.doubanio.com/m/p${i + 1}.jpg`,
      caption: `照片描述 ${i + 1}`,
      seq: i,
    }));

    const page = albumPage({
      id: 'multipage_album',
      url: 'https://www.douban.com/photos/album/multipage_album/',
      title: '多页相册测试',
      desc: '包含 36 张照片',
      createdAtRaw: '2023-01-01 10:00:00',
      privacy: 'public',
      revisionCount: 1,
      lastSeenAt: '2026-10-11T12:00:00Z',
      photos,
    }, {
      images: {
        'https://img.doubanio.com/large/p1.jpg': 'static/p1.jpg',
        'https://img.doubanio.com/large/p36.jpg': 'static/p36.jpg',
      },
    });

    assert.match(page, /^title: "多页相册测试"$/m);
    assert.match(page, /^douban_photo_count: 36$/m);
    // 第一张已映射本地路径
    assert.match(page, /static\/p1\.jpg/);
    assert.match(page, /\*照片描述 1\*/);
    // 第 36 张已映射本地路径
    assert.match(page, /static\/p36\.jpg/);
    assert.match(page, /\*照片描述 36\*/);
    // 未映射本地路径的照片回退到远程原图 URL
    assert.match(page, /https:\/\/img\.doubanio\.com\/large\/p18\.jpg/);
    assert.match(page, /\*照片描述 18\*/);

    // 验证全部 36 张照片在输出中均有呈现
    for (let i = 1; i <= 36; i++) {
      assert.ok(page.includes(`照片描述 ${i}`), `缺少照片描述 ${i}`);
    }
  });

  test('私密相册标记 douban_private 并显示锁标', () => {
    const page = albumPage({
      id: '999',
      title: '私密相册',
      privacy: 'author',
      photos: [],
      revisionCount: 1,
      lastSeenAt: '2026-10-11T12:00:00Z',
    });
    assert.match(page, /^douban_private: true$/m);
    assert.match(page, /🔒 \*\*这是一个私密相册\*\*/);
  });

  test('小组话题页包含小组信息与正文', () => {
    const page = groupTopicPage({
      id: 't1',
      title: '有人看最新一集了吗',
      body: '剧情好精彩！',
      groupId: 'g1',
      groupName: '美剧迷',
      publishedAtRaw: '2024-01-01 12:00:00',
      revisionCount: 1,
      lastSeenAt: '2026-10-11T12:00:00Z',
    });
    assert.match(page, /^douban_kind: group_topic$/m);
    assert.match(page, /^douban_group_name: "美剧迷"$/m);
    assert.match(page, /剧情好精彩！/);
  });

  test('加入的小组总览页分类展示管理与加入的小组', () => {
    const page = groupJoinsPage([
      { id: '1', name: '我创建的小组', role: 'manager', memberCount: 100, url: 'https://douban.com/group/1' },
      { id: '2', name: '普通的交流组', role: 'member', memberCount: 50, url: 'https://douban.com/group/2' },
    ]);
    assert.match(page, /^douban_kind: group_joins$/m);
    assert.match(page, /^douban_item_count: 2$/m);
    assert.match(page, /## 管理的小组 \(1\)/);
    assert.match(page, /## 加入的小组 \(1\)/);
    assert.match(page, /我创建的小组/);
    assert.match(page, /普通的交流组/);
  });
});

describe('0 个条目的类别不显示在首页与导航', () => {
  test('0 条目的类别在首页不生成小节块，也不生成空目录 _index.md', () => {
    const out = mkdtempSync(join(tmpdir(), 'doubak-zero-item-'));
    // 只有一条电影标记，0 本书，0 张相册，0 个小组话题，0 篇长文，0 篇日记，0 条广播
    generate({
      canonical: {
        marks: [mark({ medium: 'movie' })],
        subjects: [subject({ medium: 'movie' })],
        longform: [],
        broadcasts: [],
        doulists: [],
        albums: [],
        group_topics: [],
        group_joins: [],
      },
      outDir: out,
    });

    const home = readFileSync(join(out, 'content/_index.md'), 'utf-8');
    assert.match(home, /## 影视/);
    assert.doesNotMatch(home, /## 书/);
    assert.doesNotMatch(home, /## 广播/);
    assert.doesNotMatch(home, /## 日记/);
    assert.doesNotMatch(home, /## 评论/);
    assert.doesNotMatch(home, /## 豆列/);
    assert.doesNotMatch(home, /## 相册/);
    assert.doesNotMatch(home, /## 小组/);

    // 0 条目的类别不该生成各自的 _index.md
    assert.ok(!existsSync(join(out, 'content/book/_index.md')));
    assert.ok(!existsSync(join(out, 'content/broadcast/_index.md')));
    assert.ok(!existsSync(join(out, 'content/album/_index.md')));
    assert.ok(!existsSync(join(out, 'content/group/_index.md')));
    assert.ok(!existsSync(join(out, 'content/doulist/_index.md')));
  });

  test('有相册和小组时，首页正文有对应小节，且有对应文件', () => {
    const out = mkdtempSync(join(tmpdir(), 'doubak-with-albums-'));
    generate({
      canonical: {
        marks: [mark({ medium: 'movie' })],
        subjects: [subject({ medium: 'movie' })],
        longform: [],
        broadcasts: [],
        doulists: [],
        albums: [{
          upstream_id: 'a1',
          url: 'https://www.douban.com/photos/album/a1/',
          revisions: [{
            first_observed_at: '2026-10-11T10:00:00Z',
            last_observed_at: '2026-10-11T10:00:00Z',
            fields: { title: '测试相册', privacy: 'public', photos: [] },
          }],
        }],
        group_topics: [{
          upstream_id: 't1',
          url: 'https://www.douban.com/group/topic/t1/',
          revisions: [{
            first_observed_at: '2026-10-11T10:00:00Z',
            last_observed_at: '2026-10-11T10:00:00Z',
            fields: { title: '测试话题', body: '正文内容', group_id: 'g1', group_name: '测试组' },
          }],
        }],
        group_joins: [{
          upstream_id: 'g1',
          url: 'https://www.douban.com/group/g1/',
          revisions: [{
            first_observed_at: '2026-10-11T10:00:00Z',
            last_observed_at: '2026-10-11T10:00:00Z',
            fields: { name: '测试组', role: 'member', member_count: 10 },
          }],
        }],
      },
      outDir: out,
    });

    const home = readFileSync(join(out, 'content/_index.md'), 'utf-8');
    assert.match(home, /## 相册 1/);
    assert.match(home, /测试相册/);
    assert.match(home, /## 小组 1/);
    assert.match(home, /测试话题/);

    assert.ok(existsSync(join(out, 'content/album/_index.md')));
    assert.ok(existsSync(join(out, 'content/album/a1.md')));
    assert.ok(existsSync(join(out, 'content/group/_index.md')));
    assert.ok(existsSync(join(out, 'content/group/t1.md')));
    assert.ok(existsSync(join(out, 'content/group/joins.md')));
  });

  describe('站点标题与昵称呈现', () => {
    test('resolveSiteTitle 级联回退规则', () => {
      // 1. 显式指定最高优先级
      assert.equal(resolveSiteTitle({}, '自定义站名'), '自定义站名');

      // 2. 存在 nickname / displayName（嵌套在记录内或直接在 canonical.account）
      assert.equal(resolveSiteTitle({ marks: [{ account: { nickname: 'MewX' } }] }), 'MewX的豆瓣存档');
      assert.equal(resolveSiteTitle({ profile: { nickname: '叔叔' } }), '叔叔的豆瓣存档');
      assert.equal(resolveSiteTitle({ account: { nickname: '直接账号' } }), '直接账号的豆瓣存档');

      // 3. 只有 username
      assert.equal(resolveSiteTitle({ marks: [{ account: { username: 'mewcatcher' } }] }), 'mewcatcher的豆瓣存档');
      assert.equal(resolveSiteTitle({ account: { username: 'direct_user' } }), 'direct_user的豆瓣存档');

      // 4. 只有 user_id
      assert.equal(resolveSiteTitle({ marks: [{ account: { user_id: '82160871' } }] }), '82160871的豆瓣存档');
      assert.equal(resolveSiteTitle({ account: { user_id: '123456' } }), '123456的豆瓣存档');

      // 5. 兜底
      assert.equal(resolveSiteTitle({}), '我的豆瓣存档');
    });

    test('站点标题写入首页 front matter 与 hugo.toml', () => {
      const out = mkdtempSync(join(tmpdir(), 'doubak-title-'));
      generate({
        canonical: {
          marks: [mark({ account: { user_id: '82160871', username: 'mewcatcher', nickname: 'MewX' } })],
          subjects: [],
          longform: [],
          broadcasts: [],
        },
        outDir: out,
        themeDir: THEME_DIR,
      });

      const home = readFileSync(join(out, 'content/_index.md'), 'utf-8');
      assert.match(home, /title:\s*"?MewX的豆瓣存档"?/);

      const toml = readFileSync(join(out, 'hugo.toml'), 'utf-8');
      assert.match(toml, /title = "MewX的豆瓣存档"/);
    });
  });
});

