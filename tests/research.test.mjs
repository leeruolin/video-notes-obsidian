import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { importTs } from "./helpers.mjs";

let research;

before(async () => {
	research = await importTs("src/research.ts");
});

const sampleHtml = `
<ol id="b_results">
  <li class="b_algo">
    <div class="b_tpcn"><a href="https://baike.baidu.com/item/%E6%9E%81%E9%99%90">百度百科</a></div>
    <h2><a href="https://baike.baidu.com/item/%E6%9E%81%E9%99%90/12345">极限（数学概念）_百度百科</a></h2>
    <div class="b_caption"><p class="b_lineclamp2">极限是微积分中的基础概念。&nbsp;当自变量趋近于某个值时，函数值趋向的值叫做极限。&amp; 这里有一个“极限”的直观说明。<a href="#">阅读更多</a></p></div>
  </li>
  <li class="b_algo">
    <h2><a href="https://www.zhihu.com/question/123">网友关于极限的回答</a></h2>
    <p>这是一个不在白名单中的论坛答案。</p>
  </li>
  <li class="b_algo">
    <h2><a href="https://zh.wikipedia.org/wiki/%E6%9E%81%E9%99%90">极限 - 维基百科</a></h2>
    <p>极限是函数、数列以及拓扑学中的基本概念。数列的极限描述随着项数增大而稳定于一个值的趋势。</p>
  </li>
  <li class="b_algo">
    <h2><a href="https://zh.wikipedia.org/wiki/%E6%9E%81%E9%99%90">重复的维基条目</a></h2>
    <p>这条重复结果应当被去重。</p>
  </li>
</ol>`;

describe("research snippets", () => {
	test("parses Bing's organic results, decodes entities and trims the read-more suffix", () => {
		const results = research.parseBingSearchResults(sampleHtml);
		assert.equal(results.length, 3);
		assert.equal(results[0].site, "baike.baidu.com");
		assert.equal(results[0].title, "极限（数学概念）_百度百科");
		assert.match(results[0].snippet, /基础概念。 当自变量趋近于某个值时/);
		assert.match(results[0].snippet, /极限。& 这里有一个“极限”的直观说明。$/);
		assert.doesNotMatch(results[0].snippet, /阅读更多/);
	});

	test("keeps only allowlisted sites, deduplicates and assigns sequential source ids", () => {
		const sources = research.pickResearchSources(sampleHtml);
		assert.deepEqual(
			sources.map((source) => [source.id, source.site]),
			[
				["S1", "baike.baidu.com"],
				["S2", "zh.wikipedia.org"],
			],
		);
		assert.equal(sources.length, 2);
	});

	test("checks reliable hosts by domain boundary rather than substring", () => {
		assert.equal(research.isReliableSourceUrl("https://baike.baidu.com/item/x"), true);
		assert.equal(research.isReliableSourceUrl("https://dept.example.edu.cn/x"), true);
		assert.equal(research.isReliableSourceUrl("https://zh.wikipedia.org/wiki/x"), true);
		assert.equal(research.isReliableSourceUrl("https://zhihu.com/question/1"), false);
		assert.equal(research.isReliableSourceUrl("https://wikipedia.org.evil.example/x"), false);
		assert.equal(research.isReliableSourceUrl("https://example.edu.cn.user@evil.example/x"), false);
		assert.equal(research.isReliableSourceUrl("javascript:alert(1)"), false);
		assert.equal(research.isReliableSourceUrl("not a url"), false);
	});

	test("unwraps Bing's base64url redirect link and rejects unsafe protocol links", () => {
		const target = "https://zh.wikipedia.org/wiki/极限";
		const encoded = "a1" + Buffer.from(target).toString("base64url");
		const wrapped = `https://www.bing.com/ck/a?!&amp;&amp;p=abc&amp;u=${encoded}&amp;ntb=1`;
		assert.equal(research.unwrapBingUrl(wrapped), new URL(target).href);
		assert.equal(research.unwrapBingUrl("javascript:alert(1)"), null);
		assert.equal(research.unwrapBingUrl("alerts:alert(1)"), null);
	});

	test("builds a bounded query from the title, headings and user text, without code blocks or generated labels", () => {
		const query = research.buildResearchQuery(
			"线性代数笔记",
			"# 矩阵\n- 矩阵乘法不满足交换律。\n- 特征向量\n\n```js\nsecret()\n```\n〔AI 课件〕不该出现",
		);
		assert.match(query, /^线性代数 矩阵 矩阵乘法不满足交换律。/);
		assert.doesNotMatch(query, /secret|AI 课件|#|\n|`/);
		assert.ok(query.length <= 120);
		assert.equal(research.buildResearchQuery("", "   "), "");
		assert.ok(research.buildResearchQuery("标题", "长".repeat(500), 30).length <= 30);
	});

	test("searches Bing with the encoded query and gracefully tolerates errors", async () => {
		let requestedUrl = "";
		const sources = await research.searchReliableResearch("极限 数学", async (url) => {
			requestedUrl = url;
			return { status: 200, text: sampleHtml };
		});
		assert.match(requestedUrl, /^https:\/\/www\.bing\.com\/search\?q=/);
		assert.match(requestedUrl, /%E6%9E%81%E9%99%90/);
		assert.equal(sources.length, 2);

		assert.deepEqual(
			await research.searchReliableResearch("x", async () => ({ status: 503, text: "busy" })),
			[],
		);
		assert.deepEqual(
			await research.searchReliableResearch("x", async () => {
				throw new Error("offline");
			}),
			[],
		);
		assert.deepEqual(
			await research.searchReliableResearch("   ", async () => {
				throw new Error("must not be called");
			}),
			[],
		);
	});
});

describe("verified inline research citations", () => {
	const sources = [
		{
			id: "S1",
			title: "极限 <概念> & 性质",
			url: "https://baike.baidu.com/item/%E6%9E%81%E9%99%90",
			snippet: "极限是微积分中的基础概念。 当自变量趋近于某个值时，函数值趋向的值叫做极限。",
			site: "baike.baidu.com",
		},
	];

	test("renders only verbatim excerpts as small inline source links", () => {
		const result = research.applyResearchQuotes(
			"极限是看趋近。{{引文|S1|极限是微积分中的基础概念。}} 然后继续。",
			sources,
		);
		assert.equal(result.applied, 1);
		assert.equal(result.rejected, 0);
		assert.doesNotMatch(result.text, /\{\{引文/);
		assert.match(result.text, /^极限是看趋近。<small class="vn-ai-source">〔来源：<a href="https:\/\/baike\.baidu\.com\/item\//);
		assert.match(result.text, /极限 &lt;概念&gt; &amp; 性质/);
		assert.match(result.text, /：极限是微积分中的基础概念。〕<\/small> 然后继续。$/);
	});

	test("drops invented quotes, unknown or fabricated sources, and malformed quote tokens", () => {
		const raw = [
			"真实原文。",
			"{{引文|S1|这是模型编造的资料}}",
			"{{引文|S9|极限是微积分中的基础概念。}}",
			"{{引文|S1|}}",
			"{{引文|S1|短}}",
			"{{引文}}",
		].join("\n");
		const result = research.applyResearchQuotes(raw, sources);
		assert.equal(result.applied, 0);
		assert.ok(result.rejected >= 5);
		assert.equal(result.text.trim(), "真实原文。");
		assert.doesNotMatch(result.text, /编造|S9|引文/);
	});

	test("does not leave an empty bullet after a fabricated quote is removed", () => {
		const raw = "- 保留的笔记\n- {{引文|S1|这是模型编造的资料}}\n- 另一条原文";
		const result = research.applyResearchQuotes(raw, sources);
		assert.equal(result.applied, 0);
		assert.equal(result.rejected, 1);
		assert.equal(result.text, "- 保留的笔记\n- 另一条原文");
	});

	test("escapes HTML in accepted excerpts and never accepts a non-http source link", () => {
		const risky = [
			{
				id: "S1",
				title: "A & B",
				url: "javascript:alert(1)",
				snippet: "A <script>alert(1)</script> is an excerpt.",
				site: "example.edu",
			},
		];
		const result = research.applyResearchQuotes("text {{引文|S1|A <script>alert(1)</script> is an excerpt.}}", risky);
		assert.equal(result.applied, 0);
		assert.doesNotMatch(result.text, /javascript|script|引文/);

		const safe = [
			{
				id: "S1",
				title: "Title & <unsafe>",
				url: "https://example.edu/x?a=1&b=2",
				snippet: "A <script>alert(1)</script> is an excerpt.",
				site: "example.edu",
			},
		];
		const escaped = research.applyResearchQuotes("text {{引文|S1|A <script>alert(1)</script> is an excerpt.}}", safe);
		assert.equal(escaped.applied, 1);
		assert.match(escaped.text, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
		assert.match(escaped.text, /Title &amp; &lt;unsafe&gt;/);
		assert.match(escaped.text, /href="https:\/\/example\.edu\/x\?a=1&amp;b=2"/);
	});
});
