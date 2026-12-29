/**
 * 学び用RSS。AI学習・スクレイピング禁止が書いてある媒体は使わない。
 * 媒体の見出しは画面に出さない。Yahoo・Googleニュースは使わない。
 */
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { labelTitles, writeKidsNews, writeWeekendKidsNews } from './groq-sort.mjs';
import { sortTopicByTitle } from './tane-sort.mjs';

const OUT = new URL('../news.json', import.meta.url);
const MARKET_CSV = new URL('../market.csv', import.meta.url);

const FEEDS = [
  { name: '金融庁', href: 'https://www.fsa.go.jp/fsaNewsListAll_rss2.xml' },
  { name: '日本銀行', href: 'https://www.boj.or.jp/rss/whatsnew.xml' },
  { name: '日本銀行（統計）', href: 'https://www.boj.or.jp/rss/statistics.xml' },
  { name: 'JPX マーケットニュース', href: 'https://www.jpx.co.jp/rss/markets_news.xml' },
  { name: 'JPX お知らせ', href: 'https://www.jpx.co.jp/rss/jpx-news.xml' },
  { name: 'JPX 注意喚起', href: 'https://www.jpx.co.jp/rss/alerts.xml' },
  { name: 'METI Journal', href: 'https://journal.meti.go.jp/feed/' },
  { name: 'FRB', href: 'https://www.federalreserve.gov/feeds/press_all.xml' },
  { name: 'SEC', href: 'https://www.sec.gov/news/pressreleases.rss' },
  { name: 'FRB 金利', href: 'https://www.federalreserve.gov/feeds/prates.xml' },
  { name: '毎日新聞 速報', href: 'https://mainichi.jp/rss/etc/mainichi-flash.rss' },
  { name: '朝日 ビジネス', href: 'https://www.asahi.com/rss/asahi/business.rdf' },
  { name: '朝日 国際', href: 'https://www.asahi.com/rss/asahi/international.rdf' },
  { name: 'Impress Watch', href: 'https://www.watch.impress.co.jp/data/rss/1.0/ipw/feed.rdf' },
  { name: 'PC Watch', href: 'https://pc.watch.impress.co.jp/data/rss/1.0/pcw/feed.rdf' },
  { name: 'INTERNET Watch', href: 'https://internet.watch.impress.co.jp/data/rss/1.0/iw/feed.rdf' },
  { name: 'GIGAZINE', href: 'https://gigazine.net/news/rss_2.0/' }
];

const WEEKEND_FEEDS = [
  { name: 'NASA', href: 'https://www.nasa.gov/rss/dyn/breaking_news.rss' },
  { name: 'JAXA', href: 'https://www.jaxa.jp/rss/press.xml' },
  { name: '国立天文台', href: 'https://www.nao.ac.jp/feed/' },
  { name: '気象庁', href: 'https://www.jma.go.jp/bosai/forecast/rss.xml' },
  { name: '環境省', href: 'https://www.env.go.jp/press/rss.xml' },
  { name: 'GIGAZINE', href: 'https://gigazine.net/news/rss_2.0/' },
  { name: 'Impress Watch', href: 'https://www.watch.impress.co.jp/data/rss/1.0/ipw/feed.rdf' },
  { name: 'METI Journal', href: 'https://journal.meti.go.jp/feed/' }
];

const WEEKEND_SKIP = /株価|日経|ダウ|ナスダック|為替|円安|円高|決算|上場|戦争|爆撃|殺害|死亡事故|性被害/;
const WEEKEND_LIKE = /宇宙|惑星|火星|月|衛星|ロケット|星|銀河|恐竜|化石|深海|火山|地震|天気|台風|オーロラ|動物|昆虫|発明|実験|発見|ロボット|電池|水|海|森|お金|銀行|貯金/;

const WEEKEND_URLS = {
  宇宙: { url: 'https://www.nao.ac.jp/faq/', source: '国立天文台' },
  自然: { url: 'https://www.jma.go.jp/', source: '気象庁' },
  くらし: { url: 'https://www.env.go.jp/', source: '環境省' },
  お金: { url: 'https://www.boj.or.jp/about/education/index.htm', source: '日本銀行' }
};

const FALLBACK_URLS = {
  日経平均: [
    'https://www.jpx.co.jp/news/index.html',
    'https://www.jpx.co.jp/markets/indices/n225/index.html',
    'https://www.fsa.go.jp/'
  ],
  'S&P500': [
    'https://www.federalreserve.gov/newsevents.htm',
    'https://www.sec.gov/news/pressreleases',
    'https://www.federalreserve.gov/releases/h15/'
  ],
  金: [
    'https://www.boj.or.jp/',
    'https://www.boj.or.jp/statistics/index.htm',
    'https://www.fsa.go.jp/'
  ],
  原油: [
    'https://journal.meti.go.jp/',
    'https://www.meti.go.jp/',
    'https://www.boj.or.jp/statistics/index.htm'
  ]
};

function isHttpUrl(s) {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function decodeXml(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/** 見出しの日時。書いていなければ null */
function itemTime(body) {
  const m = body.match(/<(?:pubDate|dc:date|updated|published)[^>]*>([\s\S]*?)</i);
  const at = m ? Date.parse(decodeXml(m[1]).trim()) : NaN;
  return Number.isFinite(at) ? at : null;
}

function parseRssItems(xml) {
  const items = [];
  const raw = String(xml || '');
  const chunks = raw.split(/<item[\s>]/i).slice(1);
  for (const chunk of chunks) {
    const body = chunk.split(/<\/item>/i)[0] || '';
    const title = decodeXml((body.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s+/g, ' ').trim();
    const link = decodeXml((body.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1]
      || (body.match(/<link[^>]+href=["']([^"']+)["']/i) || [])[1]
      || '').trim();
    if (title && isHttpUrl(link)) items.push({ title, url: link, at: itemTime(body) });
  }
  const entries = raw.split(/<entry[\s>]/i).slice(1);
  for (const chunk of entries) {
    const body = chunk.split(/<\/entry>/i)[0] || '';
    const title = decodeXml((body.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s+/g, ' ').trim();
    const link = decodeXml((body.match(/<link[^>]+href=["']([^"']+)["']/i) || [])[1]
      || (body.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1]
      || '').trim();
    if (title && isHttpUrl(link)) items.push({ title, url: link, at: itemTime(body) });
  }
  return items;
}

function japanWeekday(date = new Date()) {
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tokyo', weekday: 'short' }).format(date);
  return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[wd] ?? 1;
}

function isJapanWeekend() {
  const w = japanWeekday();
  return w === 0 || w === 6;
}

function writeNewsFile({ kind, learnedFrom, items, disclaimer, history, errors }) {
  writeFileSync(
    fileURLToPath(OUT),
    JSON.stringify({
      updatedAt: new Date().toISOString(),
      kind,
      source: 'イエノミクス解説',
      learnedFrom,
      ...(disclaimer ? { disclaimer } : {}),
      items,
      ...(history?.length ? { history } : {}),
      ...(errors?.length ? { errors } : {})
    }, null, 2) + '\n',
    'utf8'
  );
}

function scoreWeekendTitle(title) {
  const t = String(title || '');
  if (WEEKEND_SKIP.test(t)) return -1;
  let n = 1;
  if (WEEKEND_LIKE.test(t)) n += 3;
  return n;
}

function guessWeekendAbout(title) {
  const t = String(title || '');
  if (/宇宙|惑星|火星|月|衛星|ロケット|星|銀河|NASA|JAXA/.test(t)) return '宇宙';
  if (/恐竜|化石|深海|火山|地震|天気|台風|オーロラ|動物|昆虫|海|森/.test(t)) return '自然';
  if (/お金|銀行|貯金|利息|物価|税/.test(t)) return 'お金';
  return 'くらし';
}

async function buildWeekendNews() {
  const learned = [];
  for (const feed of WEEKEND_FEEDS) {
    try {
      const items = await loadRssFeed(feed);
      learned.push(...items);
      console.log(`${feed.name} ${items.length}件（土日）`);
    } catch (e) {
      console.warn(String(e?.message || e));
    }
  }

  const ranked = learned
    .map(row => ({ ...row, score: scoreWeekendTitle(row.title) }))
    .filter(row => row.score > 0)
    .sort((a, b) => b.score - a.score);

  const { history, todayItems } = await loadPublished();
  const seen = new Set();
  const picks = ranked.filter(row => {
    const key = row.title.slice(0, 24);
    return !seen.has(key) && seen.add(key);
  });
  const briefs = Object.keys(WEEKEND_URLS).map(about => {
    const hits = picks.filter(p => guessWeekendAbout(p.title) === about).slice(0, 6);
    return {
      about,
      hit: hits[0],
      headlines: hits.map(p => p.title.slice(0, 120)),
      past: history.filter(h => h.about === about)
    };
  });
  // もう今日の記事がある欄は書き直さず、書けていない欄だけAIに頼む
  const { articles, errors } = await writeWeekendKidsNews(briefs.filter(b => !todayItems[b.about]));

  // 書けなかった欄は入れない。アプリが内蔵の日替わりトピックスで埋める
  // （ここで決まった予備記事を入れると、毎週同じ内容になってしまう）
  const written = briefs.filter(b => articles[b.about]).map(({ about, hit }) => ({
    about,
    ai: true,
    date: japanDate(),
    ...articles[about],
    url: hit?.url || WEEKEND_URLS[about].url,
    source: hit?.source || WEEKEND_URLS[about].source
  }));
  const today = japanDate();
  const items = briefs.map(b => todayItems[b.about] || written.find(i => i.about === b.about)).filter(Boolean);
  const fresh = written.map(i => ({ date: today, about: i.about, cause: i.title }));

  writeNewsFile({
    kind: 'weekend',
    learnedFrom: WEEKEND_FEEDS.map(f => f.name),
    items,
    history: history.concat(fresh),
    errors
  });
  console.log(`news.json 土日 ${items.length}件 材料${learned.length}件`);
}

/**
 * days 回前の終値からの変化率（%）。
 * market.csv は休場日に前の値をそのまま写すので、同じ値の続きは1回と数える
 * （そうしないと、休場の翌日などに「横ばい」と書いてしまう）。
 */
function movePct(col, days = 1) {
  const text = readFileSync(fileURLToPath(MARKET_CSV), 'utf8');
  const idx = { 日本: 1, アメリカ: 2, 原油: 3, 金: 4 }[col];
  const closes = text.trim().split(/\r?\n/).slice(1)
    .map(row => Number(row.split(',')[idx]))
    .filter(v => Number.isFinite(v) && v > 0)
    .filter((v, i, all) => i === 0 || v !== all[i - 1]);
  if (closes.length <= days) return 0;
  const from = closes[closes.length - 1 - days];
  return ((closes[closes.length - 1] - from) / from) * 100;
}

const HISTORY_URL = 'https://whinaotona-debug.github.io/ienomics/news.json';
const HISTORY_DAYS = 35;

/** 公開中の news.json から、これまでに書いた「動いた理由」と土日の題名を引き継ぐ（1か月の流れの説明と、題材の重なり防止のため） */
async function loadPublished() {
  try {
    const res = await fetch(`${HISTORY_URL}?t=${Date.now()}`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return { history: [], todayItems: {}, recentItems: {} };
    const json = await res.json();
    const oldest = japanDate(new Date(Date.now() - HISTORY_DAYS * 86400000));
    const history = (Array.isArray(json?.history) ? json.history : [])
      .filter(r => r?.date >= oldest && r.about && r.cause);
    // 1日に何度か動かすので、先の回でAIが書けた今日の記事を覚えておく
    const items = (Array.isArray(json?.items) ? json.items : []).filter(i => i?.ai === true && i.date);
    const since = days => japanDate(new Date(Date.now() - days * 86400000));
    const byAbout = rows => Object.fromEntries(rows.map(i => [i.about, i]));
    return {
      history,
      todayItems: byAbout(items.filter(i => i.date === japanDate())),
      recentItems: byAbout(items.filter(i => i.date >= since(3)))
    };
  } catch {
    return { history: [], todayItems: {}, recentItems: {} };
  }
}

function japanDate(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(date);
}

/** 値動きの理由になりやすい見出し。どの銘柄にも共通 */
const MARKET_WORDS = /株|相場|市場|円安|円高|為替|金利|利上げ|利下げ|日銀|FRB|FOMC|インフレ|物価|関税|半導体|人工知能|(?<![A-Za-z])AI(?![A-Za-z])|決算|上場|IPO|景気|雇用|GDP|エヌビディア|投資家/i;
const ABOUT_WORDS = {
  日経平均: /日経|東証|東京株|日本株|円安|円高|日銀|半導体/,
  'S&P500': /S&P|米国株|米株|NY株|ニューヨーク株|ダウ|ナスダック|FRB|FOMC|ウォール街|米.*(株|金利|雇用)/i,
  金: /金価格|金相場|金先物|ゴールド|貴金属/,
  原油: /原油|石油|WTI|OPEC|ガソリン|ホルムズ|中東|イラン|サウジ/i
};
const MAX_HEADLINES = 12;
const HEADLINE_DAYS = 4; // 古い発表を今日の値動きの理由にしない
// 取引所の事務的なお知らせ。値動きの理由にはならない
const NOT_A_REASON = /上場承認|上場を承認|新規上場|上場廃止|売買停止|監理銘柄|整理銘柄|呼値|立会外/;

function pickHeadlines(about, rows, topicOf) {
  const score = (row, i) =>
    (ABOUT_WORDS[about].test(row.title) ? 4 : 0)
    + (topicOf(row, i) === about ? 2 : 0)
    + (MARKET_WORDS.test(row.title) ? 1 : 0);
  const seen = new Set();
  const oldest = Date.now() - HEADLINE_DAYS * 86400000;
  return rows
    .map((row, i) => ({ title: row.title.slice(0, 120), at: row.at, n: score(row, i) }))
    .filter(r => r.n > 0 && !NOT_A_REASON.test(r.title) && (!r.at || r.at > oldest) && !seen.has(r.title) && seen.add(r.title))
    .sort((x, y) => y.n - x.n)
    .slice(0, MAX_HEADLINES)
    .map(r => r.title);
}

async function fetchFeed(feed) {
  const res = await fetch(feed.href, {
    headers: { 'User-Agent': 'ienomics-rss-learn', Accept: 'application/rss+xml, application/xml, text/xml, */*' },
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw new Error(`${feed.name} ${res.status}`);
  return parseRssItems(await res.text()).map(row => ({ ...row, source: feed.name }));
}

async function loadRssFeed(feed) {
  return fetchFeed(feed);
}

async function main() {
  if (isJapanWeekend()) {
    await buildWeekendNews();
    return;
  }

  const learned = [];
  for (const feed of FEEDS) {
    try {
      const items = await loadRssFeed(feed);
      learned.push(...items);
      const tagged = items.filter(x => sortTopicByTitle(x.title));
      console.log(`${feed.name} ${items.length}件 語彙仕分け${tagged.length}`);
    } catch (e) {
      console.warn(String(e?.message || e));
    }
  }

  const taneOf = learned.map(x => sortTopicByTitle(x.title));
  const prefer = ['JPX マーケットニュース', 'FRB', 'FRB 金利', '日本銀行', 'METI Journal', 'SEC', '金融庁', 'JPX お知らせ'];
  const groqIdx = [];
  for (const name of prefer) {
    for (let i = 0; i < learned.length && groqIdx.length < 20; i++) {
      if (learned[i].source === name && !groqIdx.includes(i)) groqIdx.push(i);
    }
  }
  const groq = await labelTitles(groqIdx.map(i => learned[i].title));
  const groqAt = new Map(groqIdx.map((i, j) => [i, groq?.[j] || '']));
  const topicOf = (row, i) => groqAt.get(i) || taneOf[i];

  const moves = {
    日経平均: movePct('日本'),
    'S&P500': movePct('アメリカ'),
    金: movePct('金'),
    原油: movePct('原油')
  };

  const pickOne = about => {
    for (let i = 0; i < learned.length; i++) {
      if (topicOf(learned[i], i) === about) return learned[i];
    }
    return { url: FALLBACK_URLS[about][0], source: '公式発表' };
  };

  const { history, recentItems } = await loadPublished();
  const marketCol = { 日経平均: '日本', 'S&P500': 'アメリカ', 金: '金', 原油: '原油' };
  const briefs = Object.keys(marketCol).map(about => ({
    about,
    pct: moves[about],
    monthPct: movePct(marketCol[about], 20),
    headlines: pickHeadlines(about, learned, topicOf),
    past: history.filter(h => h.about === about).slice(-6),
    hit: pickOne(about)
  }));
  const { articles, errors } = await writeKidsNews(briefs);

  // 定型文は使わない。書けなかった欄は、3日以内にAIが書いた記事を日付つきで残し、それも無ければ出さない
  const items = briefs.map(({ about, hit }) => {
    const article = articles[about];
    if (!article) return recentItems[about];
    const { title, blurb, topics, body } = article;
    return { about, ai: true, date: japanDate(), title, blurb, topics, body, url: hit.url, source: hit.source };
  }).filter(Boolean);

  // 同じ日に何度動いても、1銘柄1日1件にする
  const today = japanDate();
  const fresh = briefs
    .filter(b => articles[b.about]?.cause)
    .map(b => ({ date: today, about: b.about, pct: Number(b.pct.toFixed(1)), cause: articles[b.about].cause }));
  const nextHistory = history
    .filter(h => !fresh.some(f => f.about === h.about && f.date === h.date))
    .concat(fresh);

  writeNewsFile({
    kind: 'market',
    learnedFrom: FEEDS.map(f => f.name),
    disclaimer: items.length
      ? '※ニュースの見出しをもとに、AIが理由を説明しています。まちがっていることもあります。'
      : '',
    items,
    history: nextHistory,
    errors
  });
  console.log(`news.json ${items.length}件 AI${Object.keys(articles).length}件 学び${learned.length}件`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 0;
});
