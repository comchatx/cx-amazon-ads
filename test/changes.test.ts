import { expect, it, vi } from "vitest";
import load, { ask, open, read, READERS, type Line, type Receipt, type Tools } from "../extensions/changes.js";

const AT = "2026-12-25T10:00:00.000Z", BEFORE = "2026-12-25T09:30:00.000Z", LONG_AGO = "2026-12-25T08:30:00.000Z", ORIGIN = "https://advertising-api.amazon.com", SCOPE = "4100";
const ACCOUNT = [["Amazon-Advertising-API-Scope", SCOPE]];
const receipt = (method: string, path: string, body: unknown, reply?: unknown, status: number | null = 207, at = AT): Receipt => ({
  record: { origin: ORIGIN, method, path, query: [], account: ACCOUNT, fetched_at: at, http_status: status, body: body === undefined ? null : { text: JSON.stringify(body) } }, reply: () => reply,
});
const tools = (over: Partial<Tools> = {}): Tools => ({ cx: async () => undefined, recent: () => [], record: () => ({}), past: [], ...over });
/** What cx had read of the same kind of thing as a change at `path` changes. */
const seen = (reply: unknown, at = BEFORE, path = "/sp/keywords", more: object = {}): Partial<Tools> => {
  const [, family, noun] = /^\/(sp|sb\/v4|sb|sd)\/(\w+)/.exec(path)!, isGet = family === "sd" || (family === "sb" && noun === "keywords");
  const { record } = receipt(isGet ? "GET" : "POST", `/${family}/${noun}${isGet ? "" : "/list"}`, undefined, reply, 200, at);
  return { recent: () => [{ record: { ...record, ...more }, reply: () => reply }] };
};
const line = (over: Partial<Line>): Line => ({ kind: "bid", on: { type: "keyword", id: "11" }, to: 1.2, at: AT, receipt: "raw/amazon-ads/a", n: 0, ...over });
const KEYWORD = { keywordId: "11", campaignId: "77", adGroupId: "88", keywordText: "blue kettle", matchType: "EXACT", state: "ENABLED", bid: 0.9 };
const BLUE = { type: "keyword", id: "11", name: "blue kettle", match: "exact", campaignId: "77" };

// ---- One change in each family ----

it.each<[string, Receipt, unknown, object]>([
  ["Products v3, a keyword's bid", receipt("PUT", "/sp/keywords", { keywords: [{ keywordId: "11", bid: 1.2 }] }, { keywords: { success: [{ index: 0, keywordId: "11" }], error: [] } }), { keywords: [KEYWORD] }, { kind: "bid", on: BLUE, from: 0.9, to: 1.2 }],
  ["Products v3, a campaign's budget", receipt("PUT", "/sp/campaigns", { campaigns: [{ campaignId: "77", budget: { budget: 80, budgetType: "DAILY" } }] }, { campaigns: { success: [{ index: 0, campaignId: "77" }] } }),
    { campaigns: [{ campaignId: "77", name: "KETTLE broad", state: "ENABLED", budget: { budget: 60, budgetType: "DAILY" } }] }, { kind: "budget", on: { type: "campaign", id: "77", name: "KETTLE broad" }, from: 60, to: 80 }],
  ["Products v3, an ad group's bid", receipt("PUT", "/sp/adGroups", { adGroups: [{ adGroupId: "88", defaultBid: 0.5 }] }, { adGroups: { success: [{ index: 0, adGroupId: "88" }] } }),
    { adGroups: [{ adGroupId: "88", campaignId: "77", name: "Kettles", defaultBid: 0.4, state: "ENABLED" }] }, { kind: "bid", on: { type: "group", id: "88", name: "Kettles", campaignId: "77" }, from: 0.4, to: 0.5 }],
  ["Products v3, a target paused", receipt("PUT", "/sp/targets", { targetingClauses: [{ targetId: "22", state: "PAUSED" }] }, { targetingClauses: { success: [{ index: 0, targetId: "22" }] } }),
    { targetingClauses: [{ targetId: "22", campaignId: "77", state: "ENABLED", bid: 1, expressionType: "MANUAL", expression: [{ type: "ASIN_SAME_AS", value: "B0EXAMPLE1" }] }] }, { kind: "state", on: { type: "target", id: "22", name: "B0EXAMPLE1", campaignId: "77" }, from: "enabled", to: "paused" }],
  ["Products v3, a keyword archived", receipt("POST", "/sp/keywords/delete", { keywordIdFilter: { include: ["11"] } }, { keywords: { success: [{ index: 0, keywordId: "11" }] } }), { keywords: [KEYWORD] }, { kind: "state", on: BLUE, from: "enabled", to: "archived" }],
  ["Brands v4, a campaign's budget", receipt("PUT", "/sb/v4/campaigns", { campaigns: [{ campaignId: "77", budget: 40 }] }, { campaigns: { success: [{ index: 0, campaignId: "77" }] } }), { campaigns: [{ campaignId: "77", name: "Brand", budget: 30, budgetType: "DAILY", state: "ENABLED" }] },
    { kind: "budget", on: { type: "campaign", id: "77", name: "Brand" }, from: 30, to: 40 }],
  ["Brands' older keywords, answered in the order sent", receipt("PUT", "/sb/keywords", [{ keywordId: 11, adGroupId: 88, campaignId: 77, bid: 1.2 }], [{ keywordId: 11, code: "SUCCESS" }]), [{ ...KEYWORD, keywordId: 11, matchType: "exact", state: "enabled" }], { kind: "bid", on: BLUE, from: 0.9, to: 1.2 }],
  ["Brands' older targets", receipt("PUT", "/sb/targets", { targets: [{ targetId: 22, adGroupId: 88, campaignId: 77, bid: 1.2 }] }, { updateTargetSuccessResults: [{ targetId: 22, targetRequestIndex: 0 }], updateTargetErrorResults: [] }, 200),
    { targets: [{ targetId: 22, bid: 1, state: "enabled", resolvedExpressions: [{ type: "asinCategorySameAs", value: "Kettles" }] }] }, { kind: "bid", on: { type: "target", id: "22", name: "Kettles", campaignId: "77" }, from: 1, to: 1.2 }],
  ["Brands' older keywords, one archived by its path", receipt("DELETE", "/sb/keywords/11", undefined, { keywordId: 11, code: "SUCCESS" }, 200), undefined, { kind: "state", on: { type: "keyword", id: "11" }, to: "archived" }],
  ["Display, a target's bid", receipt("PUT", "/sd/targets", [{ targetId: 22, bid: 2 }], [{ code: "SUCCESS", targetId: 22 }]), [{ targetId: 22, bid: 1.5, state: "enabled", resolvedExpression: [{ type: "views", value: [{ type: "asinCategorySameAs", value: "Mugs" }] }] }],
    { kind: "bid", on: { type: "target", id: "22", name: "Mugs" }, from: 1.5, to: 2 }],
  ["v1, a keyword's bid, named by the answer", receipt("POST", "/adsApi/v1/update/targets", { targets: [{ targetId: "11", bid: { bid: 1.2 } }] },
    { success: [{ index: 0, target: { targetId: "11", campaignId: "77", negative: false, targetDetails: { keywordTarget: { keyword: "blue kettle", matchType: "EXACT" } } } }], error: [] }), undefined, { kind: "bid", on: BLUE, to: 1.2 }],
  ["v1, a campaign's budget", receipt("POST", "/adsApi/v1/update/campaigns", { campaigns: [{ campaignId: "77", budgets: [{ budgetType: "MONETARY", recurrenceTimePeriod: "DAILY", budgetValue: { monetaryBudgetValue: { monetaryBudget: { value: 25 } } } }] }] }, { success: [{ index: 0, campaign: { campaignId: "77", name: "KETTLE" } }] }),
    undefined, { kind: "budget", on: { type: "campaign", id: "77", name: "KETTLE" }, to: 25 }],
  ["v1, one archived", receipt("POST", "/adsApi/v1/delete/campaigns", { campaignIds: ["77"] }, { success: [{ index: 0, campaign: { campaignId: "77", name: "KETTLE" } }] }), undefined, { kind: "state", on: { type: "campaign", id: "77", name: "KETTLE" }, to: "archived" }],
])("reads %s", (_what, one, before, row) => { expect(read(one, tools(before === undefined ? {} : seen(before, BEFORE, one.record["path"] as string)))).toEqual([row]); });

it("reads what is made, with what it starts at and the number the answer gives it", () => {
  const made = (path: string, body: unknown, reply: unknown) => read(receipt("POST", path, body, reply), tools())[0];
  expect(made("/sp/keywords", { keywords: [{ campaignId: "77", adGroupId: "88", keywordText: "blue kettle", matchType: "EXACT", state: "ENABLED", bid: 1.2 }] }, { keywords: { success: [{ index: 0, keywordId: "11" }] } })).toEqual({ kind: "made", on: BLUE, to: 1.2 });
  expect(made("/sp/campaigns", { campaigns: [{ name: "KETTLE", targetingType: "MANUAL", state: "ENABLED", startDate: "2026-12-25", budget: { budgetType: "DAILY", budget: 20 } }] }, { campaigns: { success: [{ index: 0, campaignId: "77" }] } })).toEqual({ kind: "made", on: { type: "campaign", id: "77", name: "KETTLE" }, to: 20 });
  expect(made("/sp/negativeKeywords", { negativeKeywords: [{ campaignId: "77", keywordText: "free", matchType: "NEGATIVE_EXACT", state: "ENABLED" }] }, { negativeKeywords: { success: [{ index: 0, keywordId: "12" }] } })).toEqual({ kind: "made", on: { type: "negative", id: "12", name: "free", match: "negativeExact", campaignId: "77" } });
  expect(made("/adsApi/v1/create/targets", { targets: [{ adGroupId: "88", negative: true, targetDetails: { keywordTarget: { keyword: "free", matchType: "PHRASE" } } }] }, { success: [{ index: 0, target: { targetId: "12" } }] })?.on).toEqual({ type: "negative", id: "12", name: "free", match: "negativePhrase" });
  expect(made("/sp/negativeTargets", { negativeTargetingClauses: [{ campaignId: "77", expression: [{ type: "ASIN_SAME_AS", value: "B0EXAMPLE1" }] }] }, { negativeTargetingClauses: { success: [{ index: 0, targetId: "22" }] } })?.on).toEqual({ type: "negativeTarget", id: "22", name: "B0EXAMPLE1", campaignId: "77" });
  expect(made("/sp/productAds", { productAds: [{ campaignId: "77", adGroupId: "88", sku: "KETTLE-BLU", state: "ENABLED" }] }, { productAds: { success: [{ index: 0, adId: "33" }] } })?.on).toEqual({ type: "ad", id: "33", name: "KETTLE-BLU", campaignId: "77" });
  expect(made("/sb/v4/ads/video", { ads: [{ name: "Kettle film", adGroupId: "88", state: "ENABLED" }] }, { ads: { success: [{ index: 0, adId: "33" }] } })?.on).toEqual({ type: "ad", id: "33", name: "Kettle film" });
});

it("tells the refused from the rest, each in Amazon's own words", () => {
  const two = { keywords: [{ keywordId: "11", bid: 1.2 }, { keywordId: "12", bid: 0.01 }] };
  const rows = read(receipt("PUT", "/sp/keywords", two, { keywords: { success: [{ index: 0, keywordId: "11" }], error: [{ index: 1, errors: [{ errorType: "biddingError", errorValue: { biddingError: { reason: "BID_TOO_LOW", message: "The bid is below the minimum." } } }] }] } }), tools());
  expect(rows.map(({ how, why }) => ({ how, why }))).toEqual([{ how: undefined, why: undefined }, { how: "refused", why: "The bid is below the minimum." }]);
  const one = (path: string, body: unknown, reply: unknown, status = 207) => read(receipt(path.startsWith("/adsApi") ? "POST" : "PUT", path, body, reply, status), tools())[0];
  expect(one("/adsApi/v1/update/targets", { targets: [{ targetId: "11", bid: { bid: 1 } }] }, { success: [], error: [{ index: 0, errors: [{ code: "X", message: "Archived." }] }] })).toMatchObject({ how: "refused", why: "Archived." });
  expect(one("/sb/targets", { targets: [{ targetId: 22, bid: 1 }] }, { updateTargetSuccessResults: [], updateTargetErrorResults: [{ targetRequestIndex: 0, code: "X", details: "Not found." }] }, 200)).toMatchObject({ how: "refused", why: "Not found." });
  expect(one("/sd/targets", [{ targetId: 22, bid: 1 }], [{ code: "INVALID_ARGUMENT", description: "Bid too low." }])).toMatchObject({ how: "refused", why: "Bid too low." });
  expect(one("/sp/keywords", two, { code: "UNAUTHORIZED", details: "Not authorized." }, 401)).toMatchObject({ how: "refused", why: "Not authorized." });
  // Whether it arrived nobody can say.
  expect(read(receipt("PUT", "/sp/keywords", two, undefined, null), tools())[0]).toMatchObject({ how: "sent" });
  expect(one("/sp/keywords", two, "gateway", 502)).toMatchObject({ how: "sent" });
});

it.each<[string, Receipt]>([
  ["a list", receipt("POST", "/sp/keywords/list", { keywordIdFilter: { include: ["11"] } }, { keywords: [KEYWORD] }, 200)], ["v1's list", receipt("POST", "/adsApi/v1/query/targets", { targetIdFilter: { include: ["11"] } }, {}, 200)],
  ["a report asked for", receipt("POST", "/reporting/reports", { name: "a" }, {}, 200)], ["a v1 report put away", receipt("POST", "/adsApi/v1/delete/reports", { reportIds: ["1"] }, {}, 200)],
  ["a recommendation", receipt("POST", "/sp/targets/bid/recommendations", { adGroupId: "88" }, {}, 200)], ["the history", receipt("POST", "/history", {}, {}, 200)], ["how much of a budget is used", receipt("POST", "/sp/campaigns/budget/usage", { campaignIds: ["77"] }, {}, 200)],
  ["Brands' creatives listed", receipt("POST", "/sb/ads/creatives/list", { adId: "1" }, {}, 200)], ["a read", receipt("GET", "/sd/campaigns", undefined, [], 200)], ["a body the record could not hold", receipt("PUT", "/sp/keywords", undefined, {}, 207)],
])("reads no change in %s", (_what, one) => { expect(read(one, tools())).toEqual([]); });

it("has one line without values for a setting the page has no words for, on its campaign or by its own name", () => {
  const done = { campaigns: { success: [{ index: 0, campaignId: "77" }] } }, campaign = { type: "campaign", id: "77" };
  expect(read(receipt("PUT", "/sp/campaigns", { campaigns: [{ campaignId: "77", dynamicBidding: { strategy: "MANUAL" }, budget: { budget: 80, budgetType: "DAILY" } }] }, done), tools())).toEqual([{ kind: "budget", on: campaign, to: 80 }, { kind: "other", on: campaign }]);
  expect(read(receipt("POST", "/sp/campaigns/77/budgetRules", { budgetRuleIds: ["r1", "r2"] }, { responses: [{ code: "SUCCESS", ruleId: "r1" }, { code: "SUCCESS", ruleId: "r2" }] }), tools())).toEqual([{ kind: "other", on: campaign }]);
  expect(read(receipt("PUT", "/sp/budgetRules", { budgetRulesDetails: [{ ruleId: "r1", ruleDetails: { name: "Prime" } }] }, { responses: [{ code: "INVALID_ARGUMENT", details: "The rule has ended." }] }), tools())).toEqual([{ kind: "other", on: { type: "other", id: "r1", name: "Prime" }, how: "refused", why: "The rule has ended." }]);
  expect(read(receipt("PUT", "/portfolios", { portfolios: [{ portfolioId: "9", name: "Spring", budget: { amount: 100 } }] }, { portfolios: { success: [{ index: 0, portfolioId: "9" }] } }), tools())).toEqual([{ kind: "other", on: { type: "other", id: "9", name: "Spring" } }]);
  // A budget for a campaign's whole life is no daily budget.
  expect(read(receipt("PUT", "/sb/v4/campaigns", { campaigns: [{ campaignId: "77", budgetType: "LIFETIME", budget: 900 }] }, done), tools())).toEqual([{ kind: "other", on: campaign }]);
});

it("makes no line of a value sent as it was, nor of a setting sent as it was read", () => {
  const whole = { campaignId: "77", name: "KETTLE", state: "ENABLED", dynamicBidding: { strategy: "MANUAL" }, budget: { budget: 60, budgetType: "DAILY" } }, done = { campaigns: { success: [{ index: 0, campaignId: "77" }] } };
  expect(read(receipt("PUT", "/sp/campaigns", { campaigns: [{ ...whole, state: "PAUSED" }] }, done), tools(seen({ campaigns: [whole] }, BEFORE, "/sp/campaigns")))).toEqual([{ kind: "state", on: { type: "campaign", id: "77", name: "KETTLE" }, from: "enabled", to: "paused" }]);
});

it("takes as the old value the last thing known within the hour, and none where that is not in force", () => {
  const sent = receipt("PUT", "/sp/keywords", { keywords: [{ keywordId: "11", bid: 1.2 }] }, { keywords: { success: [{ index: 0, keywordId: "11" }] } }), from = (over: Partial<Tools>) => read(sent, tools({ record: () => sent.record, ...over }))[0]?.from;
  const own = (at: string, more: Partial<Line> = {}): Partial<Tools> => ({ past: [line({ at, to: 1, ...more })] }), later = "2026-12-25T09:45:00.000Z";
  expect(from(own(BEFORE))).toBe(1);
  expect(from({ ...seen({ keywords: [KEYWORD] }), ...own(later) })).toBe(1);
  expect(from({ ...seen({ keywords: [KEYWORD] }, later), ...own(BEFORE) })).toBe(0.9);
  expect(from({ ...seen({ keywords: [KEYWORD] }), ...own(later, { how: "refused" }) })).toBe(0.9);
  expect(from({ ...seen({ keywords: [KEYWORD] }), ...own(later, { how: "sent" }) })).toBeUndefined();
  expect(from(own(LONG_AGO))).toBeUndefined();
  // Its name is as good after a day as after a minute.
  expect(read(sent, tools({ record: () => sent.record, ...own(LONG_AGO, { on: { ...BLUE, type: "keyword", campaign: "KETTLE" } }) }))[0]?.on).toEqual({ ...BLUE, campaign: "KETTLE" });
});

it("takes no other thing's state for a campaign's, though it names the campaign, and no other ad account's reading", () => {
  const sent = receipt("PUT", "/sp/campaigns", { campaigns: [{ campaignId: "3", state: "PAUSED" }] }, { campaigns: { success: [{ index: 0, campaignId: "3" }] } }), row = { kind: "state", on: { type: "campaign", id: "3" }, to: "paused" };
  const paused = { campaignId: "3", state: "PAUSED" }, after = (over: Partial<Tools>) => read(sent, tools(over));
  expect(after(seen({ keywords: [{ ...paused, keywordId: "4" }] }))).toEqual([row]);
  expect(after(seen({ adGroups: [{ ...paused, adGroupId: "5" }] }, BEFORE, "/sp/adGroups"))).toEqual([row]);
  expect(after(seen({ campaigns: [paused] }, BEFORE, "/sb/v4/campaigns"))).toEqual([row]);
  for (const more of [{ account: [["Amazon-Advertising-API-Scope", "4200"]] }, { account: [] }, { origin: "https://advertising-api-eu.amazon.com" }, { http_status: 500 }]) expect(after(seen({ campaigns: [paused] }, BEFORE, "/sp/campaigns", more))).toEqual([row]);
  // The same campaign, read as paused five minutes before: nothing changed.
  expect(after(seen({ campaigns: [paused] }, BEFORE, "/sp/campaigns"))).toEqual([]);
  // A line of the same number tells its value only where it was the same kind of thing in the same ad account.
  const line3 = line({ kind: "state", on: { type: "campaign", id: "3", name: "KETTLE" }, to: "paused", at: BEFORE });
  expect(after({ past: [line3], record: () => receipt("PUT", "/sp/keywords", undefined).record })).toEqual([row]);
  expect(after({ past: [line3], record: () => ({ ...sent.record, account: [["Amazon-Advertising-API-Scope", "4200"]] }) })).toEqual([row]);
  expect(after({ past: [line3], record: () => sent.record })).toEqual([]);
});

it.each<[string, string, unknown, unknown, object]>([
  ["a code without words", "/sd/targets", [{ targetId: 22, bid: 1 }], [{ code: "INVALID_ARGUMENT" }], { how: "refused" }],
  ["an entry that says nothing", "/sd/targets", [{ targetId: 22, bid: 1 }], [{}], { how: "sent" }],
  ["fewer entries than were sent", "/sd/targets", [{ targetId: 22, bid: 1 }], [], { how: "sent" }],
  ["an empty answer", "/sd/targets", [{ targetId: 22, bid: 1 }], {}, { how: "sent" }],
  ["words alone", "/sd/targets", [{ targetId: 22, bid: 1 }], "done", { how: "sent" }],
  ["neither list naming it", "/sp/keywords", { keywords: [{ keywordId: "11", bid: 1 }] }, { keywords: { success: [], error: [] } }, { how: "sent" }],
  ["a thing taken in part", "/sp/keywords", { keywords: [{ keywordId: "11", bid: 1 }] }, { partialSuccess: [{ index: 0, errors: [{ message: "No." }] }] }, { how: "sent" }],
  ["a rule's code without words", "/sp/budgetRules", { budgetRulesDetails: [{ ruleId: "r1" }] }, { responses: [{ code: "Whatever", ruleId: "r1" }] }, { how: "sent" }],
])("takes no success from %s", (_what, path, body, reply, how) => { expect(read(receipt("PUT", path, body, reply), tools())[0]).toMatchObject(how); });

// ---- What is asked afterwards ----

const PROFILE = [{ profileId: 4100, countryCode: "JP", currencyCode: "JPY", accountInfo: { marketplaceStringId: "A1VC38T7YXB528", id: "A3EXAMPLE", type: "seller", name: "Example Home" } }];
const SHOP = { store: "A3EXAMPLE", storeName: "Example Home", market: "A1VC38T7YXB528", country: "JP", currency: "JPY" };
const amazon = (answers: Readonly<Record<string, unknown>>) => vi.fn(async (args: readonly string[], _body?: unknown) => answers[args[args.indexOf("--path") + 1]!]);

it("asks once for the shop, the names and the old values, by the numbers of the call and at its door", async () => {
  const [one, two] = [line({}), line({ on: { type: "keyword", id: "12" }, n: 1, how: "sent" })];
  const cx = amazon({
    "/v2/profiles": PROFILE, "/sp/keywords/list": { keywords: [{ ...KEYWORD, bid: 1.2 }, { ...KEYWORD, keywordId: "12", keywordText: "red kettle", bid: 1.2 }] }, "/sp/campaigns/list": { campaigns: [{ campaignId: "77", name: "KETTLE" }] },
    "/history": { events: [{ entityId: "11", entityType: "KEYWORD", changeType: "BID_AMOUNT", previousValue: "0.9", newValue: "1.2", timestamp: Date.parse(AT) + 1000 }, { entityId: "11", entityType: "KEYWORD", changeType: "BID_AMOUNT", previousValue: "0.1", newValue: "0.9", timestamp: Date.parse(AT) - 1000 }] },
  });
  const found = await ask([one, two], tools({ cx, record: () => receipt("PUT", "/sp/keywords", undefined).record }));
  expect(found.get(one)).toEqual({ ...SHOP, on: { ...BLUE, campaign: "KETTLE" }, from: 0.9 });
  expect(found.get(two)).toEqual({ ...SHOP, on: { ...BLUE, id: "12", name: "red kettle", campaign: "KETTLE" }, how: undefined });
  expect(cx.mock.calls.map(([args]) => args[args.indexOf("--path") + 1])).toEqual(["/v2/profiles", "/sp/keywords/list", "/history", "/sp/campaigns/list"]);
  for (const [args] of cx.mock.calls) expect(args.join(" ")).toContain(`--origin ${ORIGIN}`), expect(args).toContain(`Amazon-Advertising-API-Scope=${SCOPE}`);
  expect(cx.mock.calls[1]).toEqual([expect.arrayContaining(["Content-Type=application/vnd.spKeyword.v3+json", "Accept=application/vnd.spKeyword.v3+json"]), { keywordIdFilter: { include: ["11", "12"] }, stateFilter: { include: ["ENABLED", "PAUSED", "ARCHIVED"] } }]);
  expect(cx.mock.calls[2]![1]).toMatchObject({ eventTypes: { KEYWORD: { parents: [{ campaignId: "77" }] } }, count: 200 });
});

it("asks each family at its own place, and Display's history nowhere", async () => {
  const paths = async (method: string, path: string, on: Line["on"], answers = {}) => {
    const cx = amazon({ "/v2/profiles": PROFILE, ...answers });
    await ask([line({ on })], tools({ cx, record: () => receipt(method, path, undefined).record }));
    return cx.mock.calls.map(([args]) => args[args.indexOf("--path") + 1]).slice(1);
  };
  expect(await paths("PUT", "/sb/keywords", { type: "keyword", id: "11" }, { "/sb/keywords": [{ ...KEYWORD, keywordId: 11 }] })).toEqual(["/sb/keywords", "/history", "/sb/v4/campaigns/list"]);
  expect(await paths("PUT", "/sd/targets", { type: "target", id: "22" })).toEqual(["/sd/targets"]);
  expect(await paths("PUT", "/sb/targets", { type: "target", id: "22" }, { "/history": { events: [{ entityId: "22", entityType: "PRODUCT_TARGETING", changeType: "BID_AMOUNT", newValue: "1.2", previousValue: "1", timestamp: Date.parse(AT), metadata: { targetingExpression: "asin=\"B0EXAMPLE1\"", campaignId: "77" } }] } })).toEqual(["/history", "/sb/v4/campaigns/list"]);
  // Ads API v1 lists one kind of ad at a time.
  expect(await paths("POST", "/adsApi/v1/update/targets", { type: "target", id: "11" }, { "/adsApi/v1/query/targets": { targets: [] } })).toEqual(["/adsApi/v1/query/targets", "/adsApi/v1/query/targets", "/adsApi/v1/query/targets", "/history"]);
});

it("asks nothing for a change whose ad account no record names", async () => {
  const cx = amazon({});
  expect((await ask([line({})], tools({ cx, record: () => ({ origin: ORIGIN, account: [["x-cx-store", "second"]] }) }))).size).toBe(0);
  expect(cx).not.toHaveBeenCalled();
});

it("leaves a change alone once all of it is known, and a refused one's old value unasked", () => {
  const whole = line({ store: "A3EXAMPLE", on: { type: "keyword", id: "11", name: "blue kettle", campaign: "KETTLE" }, from: 0.9 }), { from: _, ...unread } = whole;
  const all = [whole, { ...unread, how: "refused" as const }, { ...whole, kind: "other", on: { type: "other" as const, id: "9" } }];
  expect(open(all)).toEqual([]);
  const still = [{ ...whole, how: "sent" as const }, unread, { ...whole, on: { type: "keyword" as const, id: "11" } }, { ...whole, on: { type: "keyword" as const, id: "11", name: "blue kettle" } }, line({ from: 0.9, on: whole.on })];
  expect(open(still)).toEqual(still);
});

it("answers cx-sources' question with its reader, asked about at once", () => {
  const add = vi.fn();
  load({ events: { on: (name: string, listen: (data: unknown) => void) => { expect(name).toBe(READERS); listen({ add }); } } } as never);
  expect(add).toHaveBeenCalledExactlyOnceWith({ source: "amazon-ads", kinds: ["bid", "budget", "state", "made", "other"], first: 0, read, open, ask });
});
