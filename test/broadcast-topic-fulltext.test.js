import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { project } from '../src/projection.js';
import { buildPages } from '../src/pages.js';
import { buildSearchIndex } from '../src/search.js';
import { buildImageIndex, subdirFor, fileNameFor } from '../src/image-index.js';

const EMBED_IMG = 'https://img3.doubanio.com/view/group_topic/l/public/p999001.jpg';
const TIMELINE_IMG = 'https://img1.doubanio.com/view/status/raw/public/s999001.jpg';

function makeCompletedLongBroadcast() {
  const fullText = '长广播第一段：这是列表页里可见的开头。\n\n长广播第二段：此前被截断的正文与参考链接。';
  return {
    canonical_version: 'canonical/1.4',
    identity_layer: 'upstream_id',
    upstream_id: '9001',
    account: { user_id: '111', username: 'example', nickname: '示例作者' },
    url: 'https://www.douban.com/topic/7001/?_spm_id=example&_dtcc=1',
    revisions: [{
      parser_version: 'doubak-data-parser/0.19.0',
      first_observed_at: '2026-10-15T22:01:00+08:00',
      last_observed_at: '2026-10-16T22:00:00+08:00',
      fields: {
        posted_at: {
          raw: '2026-10-15 21:48:00',
          iso: '2026-10-15T21:48:00+08:00',
          precision: 'second',
          timezone_assumption: 'Asia/Shanghai',
        },
        title: null,
        text: fullText,
        text_parts: [
          { text: '长广播第一段：这是列表页里可见的开头。\n\n长广播第二段：此前被截断的正文与' },
          { text: '参考链接', url: 'https://example.org/ref' },
          { text: '。' },
        ],
        action: '说',
        action_parts: null,
        visibility: 'public',
        status: null,
        rating: null,
        target_type: null,
        target_id: null,
        target_title: null,
        images: [TIMELINE_IMG, EMBED_IMG],
        text_truncated: false,
        full_text_url: 'https://www.douban.com/topic/7001/?_spm_id=example&_dtcc=1',
      },
      digests: {},
      observations: [{ observed_at: '2026-10-15T22:01:00+08:00' }],
    }],
  };
}

test('completed personal-topic long broadcast renders full multi-paragraph body, links, and local embedded images without truncation notice', () => {
  const canonical = {
    marks: [],
    subjects: [],
    longform: [],
    broadcasts: [makeCompletedLongBroadcast()],
  };

  // Verify buildImageIndex indexes asset.longform_embed alongside asset.status_photo into uploads/
  const idx = buildImageIndex([{
    host: 'bundle-1',
    rows: [
      {
        capture_id: 'b1#000010',
        route_key: 'asset.status_photo',
        surface: 'asset',
        verdict: 'ok',
        url: TIMELINE_IMG,
        content_type: 'image/jpeg',
      },
      {
        capture_id: 'b1#000011',
        route_key: 'asset.longform_embed',
        surface: 'asset',
        verdict: 'ok',
        url: EMBED_IMG,
        content_type: 'image/jpeg',
      },
    ],
  }]);
  assert.ok(idx.byUrl.has(TIMELINE_IMG));
  assert.ok(idx.byUrl.has(EMBED_IMG));
  assert.equal(subdirFor(idx.byUrl.get(EMBED_IMG).row), 'uploads');

  const images = Object.fromEntries(
    [TIMELINE_IMG, EMBED_IMG].map((url) => {
      const { row } = idx.byUrl.get(url);
      return [url, `/${subdirFor(row)}/${fileNameFor(url, row.content_type)}`];
    }),
  );

  const projected = project(canonical);
  assert.equal(projected.broadcasts.length, 1);
  assert.equal(projected.broadcasts[0].textTruncated, false);
  assert.equal(projected.broadcasts[0].fullText, null);

  const result = buildPages(projected, { images });
  assert.deepEqual(result.remote, [], 'all timeline and detail-embedded images resolve locally');
  const files = new Map(result.files);
  const monthPage = files.get('content/broadcast/2026-10.md');
  assert.ok(monthPage, 'expected broadcast month page');
  assert.match(monthPage, /长广播第一段：这是列表页里可见的开头。/);
  assert.match(monthPage, /长广播第二段：此前被截断的正文与\[参考链接\]\(https:\/\/example\.org\/ref\)。/);
  assert.match(monthPage, /\/uploads\/s999001\.jpg/);
  assert.match(monthPage, /\/uploads\/p999001\.jpg/);
  assert.doesNotMatch(monthPage, /豆瓣在这里截断了/);
  assert.doesNotMatch(monthPage, /\.\.\/note\/7001\.md/);

  const homePage = files.get('content/_index.md');
  assert.ok(homePage);
  assert.match(homePage, /长广播第二段：此前被截断的正文与\[参考链接\]\(https:\/\/example\.org\/ref\)。/);
  assert.doesNotMatch(homePage, /豆瓣在这里截断了/);

  // Full text (including formerly truncated second paragraph) must be searchable.
  const { rows: searchRows } = buildSearchIndex(projected);
  const bcRow = searchRows.find((r) => r.t === 'b');
  assert.ok(bcRow);
  assert.equal(bcRow.u, 'broadcast/2026-10');
  assert.match(bcRow.c, /长广播第二段：此前被截断的正文与参考链接/);
});

test('completed personal-topic long broadcast preserves rich-text bullet list markers while plain broadcasts keep escaping them', () => {
  const richBc = makeCompletedLongBroadcast();
  const listText = '要点：\n\n- 检查 text_parts 转义\n- 见 https://example.org/item 说明';
  richBc.revisions[0].fields.text = listText;
  richBc.revisions[0].fields.text_parts = [
    { text: '要点：\n\n- 检查 text_parts 转义\n- ' },
    { text: '见链接', url: 'https://example.org/item' },
    { text: ' 说明' },
  ];

  const plainBc = makeCompletedLongBroadcast();
  plainBc.upstream_id = '9002';
  plainBc.url = 'https://www.douban.com/people/111/status/9002/';
  plainBc.revisions[0].fields.posted_at = {
    raw: '2026-10-14 10:00:00',
    iso: '2026-10-14T10:00:00+08:00',
    precision: 'second',
    timezone_assumption: 'Asia/Shanghai',
  };
  plainBc.revisions[0].fields.text = '- 用户手打的连字符行';
  plainBc.revisions[0].fields.text_parts = null;
  plainBc.revisions[0].fields.full_text_url = null;
  plainBc.revisions[0].fields.text_truncated = false;

  const built = buildPages(project({ marks: [], subjects: [], longform: [], broadcasts: [richBc, plainBc] }));
  const files = new Map(built.files);
  const md = files.get('content/broadcast/2026-10.md');
  assert.match(md, /\n- 检查 text\\_parts 转义\n- \[见链接\]\(https:\/\/example\.org\/item\) 说明\n/);
  assert.match(md, /\n\\- 用户手打的连字符行\n/);
  const homeMd = files.get('content/_index.md');
  assert.match(homeMd, /\n- 检查 text\\_parts 转义\n- \[见链接\]\(https:\/\/example\.org\/item\) 说明\n/);
});

test('theme CSS scopes homepage cover strips, see-all pills, and broadcast image links away from long-broadcast rich text', () => {
  const cssPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'theme', 'hugo', 'static', 'site.css');
  const css = readFileSync(cssPath, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  // Homepage cover strips must require cover-image list items, never bare `.section-home ul`
  assert.doesNotMatch(css, /\.section-home ul\s*\{/, 'bare .section-home ul would flatten broadcast bullet lists into a horizontal flex strip');
  assert.doesNotMatch(css, /\.section-home ul:has\(> li:nth-child\(\d+\)\)\s*\{/, 'fade mask must not apply to long bullet lists without cover images');
  assert.doesNotMatch(css, /\.section-home ul\s+(?:img|a:hover img)\s*\{/, 'cover sizing must stay scoped to cover-strip lists');
  assert.match(css, /\.section-home ul:has\(> li > a\[href\$="\.html"\] > img\)\s*\{[^}]*display:\s*flex/);
  assert.match(css, /\.section-home ul:has\(> li:nth-child\(10\)\):has\(> li > a\[href\$="\.html"\] > img\)\s*\{[^}]*mask-image/);

  // Homepage "看全部" pill rules must only target local section/filter index links, never inline broadcast links
  for (const m of css.matchAll(/\.section-home p:not\(:has\(img\)\)[^{]*\{/g)) {
    assert.match(
      m[0],
      /a\[href\$="\/index\.html"\]:not\(\[href\^="http"\]\):only-child:not\(\[title\]\)/,
      `homepage see-all pill selector would style inline broadcast links: ${m[0].trim()}`,
    );
  }

  // Broadcast photo thumbnail `line-height: 0` must only target links wrapping an <img>, never inline text links
  assert.doesNotMatch(css, /\.section-broadcast [^,{]*p a:not\(\[href\$="\.html"\]\)\s*[,{]/);
  assert.match(css, /\.section-broadcast article p a:not\(\[href\$="\.html"\]\):has\(> img\)\s*\{[^}]*line-height:\s*0/);
});
