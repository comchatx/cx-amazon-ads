import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * What a change of an ad looks like at Amazon, for the record of changes cx-sources keeps (its `extensions/changes.ts`, whose types these are,
 * in the parts used here). The two packages meet on pi's event bus alone: neither loads the other's code. The shapes are those of Amazon's
 * specifications of Sponsored Products v3, Sponsored Brands v3 and v4, Sponsored Display, Ads API v1 and Change History.
 */
export const READERS = "cx-sources:change-readers:v1";
type Json = { readonly [key: string]: unknown };
type Type = "campaign" | "group" | "ad" | "keyword" | "target" | "negative" | "negativeTarget" | "other";
type On = { readonly type: Type; readonly id?: string; readonly name?: string; readonly match?: string; readonly campaign?: string; readonly campaignId?: string };
export type Row = {
  readonly kind: string; readonly on: On; readonly store?: string; readonly storeName?: string; readonly market?: string; readonly country?: string; readonly currency?: string;
  readonly from?: unknown; readonly to?: unknown; readonly how?: "sent" | "refused" | undefined; readonly why?: string;
};
export type Line = Row & { readonly at: string; readonly receipt: string; readonly n: number };
export type Receipt = { readonly record: Json; readonly reply: () => unknown };
export type Tools = {
  readonly cx: (args: readonly string[], body?: unknown) => Promise<unknown>; readonly recent: (at: string) => Iterable<Receipt>;
  readonly record: (line: Line) => Json; readonly past: readonly Line[];
};

const HOUR = 3_600_000, MINUTE = 60_000;
const object = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): readonly Json[] => (Array.isArray(value) ? value.filter(object) : []);
const of = (value: unknown, ...keys: readonly string[]): unknown => keys.reduce<unknown>((at, key) => (Array.isArray(at) ? of(at[0], key) : object(at) ? at[key] : undefined), value);
const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);
const amount = (value: unknown): number | undefined => { const n = typeof value === "string" && value !== "" ? Number(value) : value; return typeof n === "number" && Number.isFinite(n) ? n : undefined; };
const idOf = (value: unknown): string | undefined => (typeof value === "number" ? String(value) : text(value));
const pairs = (value: unknown): readonly (readonly [string, string])[] => (Array.isArray(value) ? value as readonly (readonly [string, string])[] : []);
/** Every string under a value, at the keys that match. */
const words = (value: unknown, keys: RegExp, key = ""): string[] => (typeof value === "string" ? (keys.test(key) && value !== "" ? [value] : [])
  : Array.isArray(value) ? value.flatMap((one) => words(one, keys, key)) : object(value) ? Object.entries(value).flatMap(([name, one]) => words(one, keys, name)) : []);
type Defined<T> = { [K in keyof T as undefined extends T[K] ? never : K]: T[K] } & { [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined> };
const defined = <T extends object>(value: T): Defined<T> => Object.fromEntries(Object.entries(value).filter(([, one]) => one !== undefined)) as Defined<T>;
const chunks = <T>(all: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(all.length / size) }, (_, n) => all.slice(n * size, (n + 1) * size));

// ---- The call ----

type Family = "sp" | "sb" | "sb4" | "sd" | "v1";
type Act = { readonly family: Family; readonly noun: string; readonly verb: "make" | "change" | "archive" | "other"; readonly id?: string };
const NOUNS: Readonly<Record<string, readonly [Type, string]>> = {
  campaigns: ["campaign", "campaignId"], adGroups: ["group", "adGroupId"], productAds: ["ad", "adId"], ads: ["ad", "adId"], keywords: ["keyword", "keywordId"], targets: ["target", "targetId"],
  negativeKeywords: ["negative", "keywordId"], campaignNegativeKeywords: ["negative", "keywordId"], negativeTargets: ["negativeTarget", "targetId"], campaignNegativeTargets: ["negativeTarget", "targetId"],
};
/** A `POST` that changes something the page has no words of its own for. Any other `POST`, a list or a recommendation, changes nothing. */
const OTHERS = /\/(?:budgetRules(?:Association)?|optimizationRules|disassociate|rules\/(?:campaignOptimization(?:\/state)?|optimization)|targetPromotionGroups(?:\/targets)?|delete|deny|themes|creatives|creatives\/(?!list|preview)\w+|portfolios)$/;

function actOf(record: Json): Act | undefined {
  const method = record["method"], path = text(record["path"]) ?? "";
  if (method !== "POST" && method !== "PUT" && method !== "PATCH" && method !== "DELETE") return undefined;
  const one = /^\/adsApi\/v1\/(create|update|delete)\/(campaigns|adGroups|ads|targets|adAssociations|adExtensions|portfolios)$/.exec(path);
  if (one !== null) return { family: "v1", noun: one[2]!, verb: one[2]! in NOUNS ? ({ create: "make", update: "change", delete: "archive" } as const)[one[1] as "create"] : "other" };
  const old = /^\/(?:(sp|sd|sb)\/(v4\/)?|portfolios\b)(?:(\w+)(?:\/([^/]+))?$)?/.exec(path);
  if (old === null) return undefined;
  const family: Family = old[2] !== undefined ? "sb4" : ((old[1] ?? "sp") as Family), noun = old[3] ?? "", tail = old[4];
  if (noun in NOUNS) {
    if (tail === undefined) return { family, noun, verb: method === "POST" ? "make" : "change" };
    if (method === "DELETE") return { family, noun, verb: "archive", id: tail };
    if (method === "POST" && tail === "delete") return { family, noun, verb: "archive" };
    // Sponsored Brands makes each form of ad at a path of its own.
    if (method === "POST" && family === "sb4" && noun === "ads" && tail !== "list") return { family, noun, verb: "make" };
  }
  return method !== "POST" || OTHERS.test(path) ? { family, noun, verb: "other" } : undefined;
}

/** What a read listed: its family and the kind of thing, for a reply that came whole. */
function listOf(record: Json): Pick<Act, "family" | "noun"> | undefined {
  const status = record["http_status"], path = text(record["path"]) ?? "";
  if (typeof status !== "number" || status >= 300) return undefined;
  const one = record["method"] === "POST" ? /^\/(?:(adsApi\/v1)\/query\/(\w+)|(sp|sb\/v4|sb)\/(\w+)\/list)$/.exec(path) : record["method"] === "GET" ? /^\/(?:()()|(sb|sd)\/(\w+)(?:\/(?:extended\/)?\d+|\/extended)?)$/.exec(path) : null;
  const noun = one?.[2] || one?.[4];
  return noun === undefined || !(noun in NOUNS) ? undefined : { family: one![1] ? "v1" : one![3] === "sb/v4" ? "sb4" : (one![3] as Family), noun };
}
const scopeOf = (record: Json): string | undefined => pairs(record["account"]).find(([name]) => /scope$/i.test(name))?.[1];
/** Whether two calls are of one kind of thing in one ad account: a number alone does not say which thing it is, as each names its campaign's too. */
const isSame = (a: Pick<Act, "family" | "noun"> | undefined, b: Act, one: Json, other: Json): boolean =>
  a !== undefined && a.family === b.family && a.noun === b.noun && scopeOf(one) !== undefined && scopeOf(one) === scopeOf(other) && one["origin"] === other["origin"];

/** What a body names, one by one: its list, the numbers of a filter, or itself. */
function itemsOf(body: unknown, key: string): readonly Json[] {
  if (Array.isArray(body)) return list(body);
  if (!object(body)) return [];
  const all = Object.values(body).map((one) => (Array.isArray(one) ? one : of(one, "include"))).find((one): one is unknown[] => Array.isArray(one));
  return all === undefined ? [body] : all.flatMap((one) => (object(one) ? [one] : idOf(one) === undefined ? [] : [{ [key]: one }]));
}

// ---- A thing, as a request or a reply has it ----

const STATES = ["enabled", "paused", "archived"];
const AUTO: Readonly<Record<string, string>> = {
  QUERY_HIGH_REL_MATCHES: "Close match", QUERY_BROAD_REL_MATCHES: "Loose match", ASIN_SUBSTITUTE_RELATED: "Substitutes", ASIN_ACCESSORY_RELATED: "Complements",
  SEARCH_CLOSE_MATCH: "Close match", SEARCH_LOOSE_MATCH: "Loose match", PRODUCT_SUBSTITUTES: "Substitutes", PRODUCT_COMPLEMENTS: "Complements",
};
/** Its bid, its daily budget and its state, where they are named. */
function valuesOf(item: Json): Readonly<Record<string, unknown>> {
  const budget = Array.isArray(item["budgets"]) ? of(item["budgets"], "budgetValue", "monetaryBudgetValue", "monetaryBudget", "value") : of(item["budget"], "budget") ?? item["budget"];
  const span = text(of(item["budgets"], "recurrenceTimePeriod") ?? of(item["budget"], "budgetType") ?? item["budgetType"])?.toLowerCase();
  const state = text(item["state"])?.toLowerCase();
  return defined({
    bid: amount(item["bid"]) ?? amount(of(item["bid"], "bid")) ?? amount(of(item["bid"], "defaultBid")) ?? amount(item["defaultBid"]),
    budget: span === undefined || span === "daily" ? amount(budget) : undefined, state: STATES.includes(state ?? "") ? state : undefined,
  });
}
/** The fields a change may name that are no change of their own. */
const QUIET = /Ids?$|^(?:state|bid|defaultBid|budget|budgets|budgetType|adProduct|marketplaces|marketplaceScope)$/;
const settingsOf = (item: Json): readonly string[] => {
  const values = valuesOf(item), has = (kind: string, ...keys: readonly string[]) => (kind in values ? [] : keys.filter((key) => item[key] !== undefined));
  return [...Object.keys(item).filter((key) => !QUIET.test(key)), ...has("bid", "bid", "defaultBid"), ...has("budget", "budget", "budgets"), ...has("state", "state")];
};

/** What it is and what it is called. */
function onOf(type: Type, item: Json): On {
  const details = item["targetDetails"], keyword = of(details, "keywordTarget"), isShut = item["negative"] === true || type === "negative" || type === "negativeTarget";
  const is: Type = type !== "target" && type !== "negativeTarget" ? type : keyword !== undefined ? (isShut ? "negative" : "keyword") : isShut ? "negativeTarget" : "target";
  const said = text(item["matchType"] ?? of(keyword, "matchType"))?.toLowerCase().replace(/_(\w)/g, (_, one: string) => one.toUpperCase()).replace(/^negative(\w)/, (_, one: string) => one);
  const match = said === undefined ? undefined : is === "negative" ? `negative${said[0]!.toUpperCase()}${said.slice(1)}` : said;
  const expression = item["resolvedExpression"] ?? item["resolvedExpressions"] ?? item["expression"] ?? item["expressions"];
  const aimed = [words(details, /Resolved$/), words(details, /^productId$|^audienceId$/), words(expression, /^value$/), words(details ?? expression, /^matchType$|^type$/).map((one) => AUTO[one] ?? one)].find((some) => some.length > 0);
  const name = is === "keyword" || is === "negative" ? text(item["keywordText"] ?? of(keyword, "keyword")) : is === "target" || is === "negativeTarget" ? aimed?.join(", ")
    : text(item["name"]) ?? (is === "ad" ? text(item["sku"] ?? item["asin"]) ?? words(item["creative"], /^(?:productId|asins?|sku)$/)[0] : undefined);
  return defined({ type: is, name, match: is === "keyword" || is === "negative" ? match : undefined, campaignId: is === "campaign" ? undefined : idOf(item["campaignId"]) }) as On;
}

/** Every thing in a reply to a read, by its number. */
function* thingsIn(reply: unknown, key: string): Generator<readonly [string, Json]> {
  const all = Array.isArray(reply) ? [reply] : object(reply) ? [...Object.values(reply).filter(Array.isArray), [reply]] : [];
  for (const item of all.flatMap(list)) { const id = idOf(item[key]); if (id !== undefined) yield [id, item]; }
}

// ---- What Amazon answered ----

type Outcome = { readonly how?: "sent" | "refused"; readonly why?: string; readonly item: Json };
const saying = (value: unknown): string | undefined => words(value, /^(?:message|details|description)$/)[0];

/** What became of the `n`th thing sent: there at once where the answer says so, refused where it says so, and `sent` where it says neither. */
function outcomeOf(reply: unknown, status: unknown, n: number): Outcome {
  if (typeof status !== "number" || status >= 500) return { how: "sent", item: {} };
  if (status >= 400) return defined({ how: "refused" as const, why: saying(reply), item: {} });
  // Products and Brands v4 answer under the list's own name, v1 at the top, Brands' older targets under names of their own.
  const answer = object(reply) ? [reply, ...Object.values(reply).filter(object)].find((one) => Object.keys(one).some((key) => /success|error/i.test(key))) : undefined;
  if (answer !== undefined) {
    const here = (part: RegExp): Json | undefined => Object.entries(answer).filter(([key]) => part.test(key)).flatMap(([, all]) => list(all)).find((one) => Object.entries(one).some(([key, value]) => /index$/i.test(key) && value === n));
    const done = here(/^(?!partial).*success/i), failed = here(/error/i), partly = here(/^partial/i);
    if (done !== undefined) return { item: { ...done, ...Object.values(done).find(object) } };
    // Of a thing taken in part the answer does not say which part: what it lists afterwards does.
    if (partly !== undefined) return { how: "sent", item: { ...Object.values(partly).find(object) } };
    return failed === undefined ? { how: "sent", item: {} } : defined({ how: "refused" as const, why: saying(failed), item: {} });
  }
  // Brands' older keywords, Display and the rules answer in the order sent.
  const inOrder = Array.isArray(reply) ? reply : of(reply, "responses"), one: unknown = Array.isArray(inOrder) ? inOrder[n] : reply;
  if (!object(one)) return { how: "sent", item: {} };
  const code = text(one["code"]), why = saying(one["errors"]) ?? saying(one), refused = defined({ how: "refused" as const, why, item: {} });
  if (list(one["errors"]).length > 0) return refused;
  if (code !== undefined && /^(?:SUCCESS|OK|2\d\d)$/i.test(code)) return { item: one };
  // Of a rule Amazon names no word of success, only that one that failed says why; elsewhere every other code is a failure's.
  return code === undefined || (!Array.isArray(reply) && Array.isArray(inOrder) && why === undefined) ? { how: "sent", item: {} } : refused;
}

export function read({ record, reply }: Receipt, tools: Tools): readonly Row[] {
  const act = actOf(record);
  if (act === undefined) return [];
  const at = record["fetched_at"] as string, answer = reply(), status = record["http_status"];
  let body: unknown;
  try { body = JSON.parse(text(of(record["body"], "text")) ?? "null"); } catch { return []; }
  if (act.verb === "other") return otherRows(record, body, answer, status);
  const [type, key] = NOUNS[act.noun]!, sent = act.id === undefined ? itemsOf(body, key) : [{ [key]: act.id }];

  const wanted = new Set(sent.map((item) => idOf(item[key]))), known = new Map<string, { at: string; item: Json }>();
  for (const one of tools.recent(at)) {
    if (act.verb === "make" || [...wanted].every((id) => id === undefined || known.has(id))) break;
    if (!isSame(listOf(one.record), act, one.record, record)) continue;
    for (const [id, item] of thingsIn(one.reply(), key)) if (wanted.has(id) && !known.has(id) && (Object.keys(valuesOf(item)).length > 0)) known.set(id, { at: one.record["fetched_at"] as string, item });
  }
  const past = tools.past;
  const isLine = (line: Line): boolean => { const made = tools.record(line); return isSame(actOf(made), act, made, record); };
  return sent.flatMap((item, n): Row[] => {
    const { item: made, ...outcome } = outcomeOf(answer, status, n), id = idOf(item[key]) ?? idOf(made[key]), seen = id === undefined ? undefined : known.get(id);
    const older = past.filter((line) => id !== undefined && line.on.id === id && isLine(line)), called = older.find((line) => line.on.name !== undefined)?.on;
    // The oldest knowledge first, each newer one over it: what cx had read, what the answer holds, what was sent.
    const on = { ...called, ...defined({ id }), ...onOf(type, { ...seen?.item, ...made, ...item }) };
    const values = act.verb === "archive" ? { state: "archived" } : valuesOf(item);
    if (act.verb === "make") return [{ kind: "made", on, ...defined({ to: values["bid"] ?? values["budget"] }), ...outcome }];
    const before = (kind: string): { readonly from?: unknown } => {
      const own = older.filter((line) => line.kind === kind && line.how !== "refused" && line.at <= at && Date.parse(line.at) >= Date.parse(at) - HOUR).sort((a, b) => (a.at < b.at ? 1 : -1))[0];
      if (own !== undefined && (seen === undefined || own.at >= seen.at)) return own.how === "sent" ? {} : { from: own.to };
      const was = seen === undefined ? {} : valuesOf(seen.item);
      return kind in was ? { from: was[kind] } : {};
    };
    const rows = Object.entries(values).map(([kind, to]): Row => ({ kind, on, ...before(kind), to, ...outcome })).filter((row) => !("from" in row) || row.from !== row.to);
    // A setting sent as it was read is no change, and no line.
    const settings = settingsOf(item).filter((name) => seen === undefined || JSON.stringify(seen.item[name]) !== JSON.stringify(item[name]));
    return settings.length > 0 && act.verb === "change" ? [...rows, { kind: "other", on, ...outcome }] : rows;
  });
}

/** A change the page has no words of its own for: a line a campaign it touches, else one for the thing itself. */
function otherRows(record: Json, body: unknown, answer: unknown, status: unknown): readonly Row[] {
  const named = /\/campaigns\/([^/]+)\//.exec(text(record["path"]) ?? "")?.[1], items = itemsOf(body, "id");
  const rows = (items.length === 0 ? [{}] : items).flatMap((item: Json, n) => {
    const { item: _, ...outcome } = outcomeOf(answer, status, n);
    const campaigns = [...new Set([named ?? item["campaignId"], ...(Array.isArray(item["campaignIds"]) ? item["campaignIds"] : [])].map(idOf).filter((id) => id !== undefined))];
    const name = text(item["name"]) ?? text(of(item["ruleDetails"], "name")), id = idOf(Object.entries(item).find(([key]) => /^id$|Id$/.test(key))?.[1]);
    return (campaigns.length > 0 ? campaigns.map((id): On => ({ type: "campaign", id })) : [defined({ type: "other" as const, id, name }) as On]).map((on): Row => ({ kind: "other", on, ...outcome }));
  });
  // Several rules put on one campaign are one change of it.
  return [...new Map(rows.map((row) => [JSON.stringify(row), row])).values()];
}

// ---- What is asked after a change ----

const VALUES = ["bid", "budget", "state"];
const isUnnamed = ({ on }: Line): boolean => on.type !== "other" && on.id !== undefined && (on.name === undefined || (on.type !== "campaign" && on.campaign === undefined));
const isUnread = (line: Line): boolean => VALUES.includes(line.kind) && line.on.id !== undefined && !("from" in line) && line.how !== "refused";

/** What is not known of a change yet: whether it is in force, whose it is, what it is called, or what it was. */
export const open = (lines: readonly Line[]): readonly Line[] => lines.filter((line) => line.how === "sent" || line.store === undefined || isUnnamed(line) || isUnread(line));

const MEDIA: Readonly<Record<string, string>> = {
  "sp campaigns": "spCampaign.v3", "sp adGroups": "spAdGroup.v3", "sp productAds": "spProductAd.v3", "sp keywords": "spKeyword.v3", "sp targets": "spTargetingClause.v3", "sp negativeKeywords": "spNegativeKeyword.v3",
  "sp negativeTargets": "spNegativeTargetingClause.v3", "sp campaignNegativeKeywords": "spCampaignNegativeKeyword.v3", "sp campaignNegativeTargets": "spCampaignNegativeTargetingClause.v3",
  "sb4 campaigns": "sbcampaignresource.v4", "sb4 adGroups": "sbadgroupresource.v4", "sb4 ads": "sbadresource.v4",
};
const PRODUCTS = ["SPONSORED_PRODUCTS", "SPONSORED_BRANDS", "SPONSORED_DISPLAY"], AT_ONCE = 100, PAGES = 10;
type Call = (args: readonly string[], body?: unknown) => Promise<unknown>;

/** Things by their numbers, as Amazon lists them now. Brands' product targets have no list by number: their names come with their history. */
async function listed(call: Call, family: Family, noun: string, ids: readonly string[]): Promise<ReadonlyMap<string, Json>> {
  const found = new Map<string, Json>(), key = NOUNS[noun]![1], filter = noun === "productAds" ? "adIdFilter" : `${noun.slice(0, -1)}IdFilter`;
  const keep = (reply: unknown): void => { for (const [id, item] of thingsIn(reply, key)) found.set(id, item); };
  for (const some of chunks(ids, AT_ONCE)) {
    if (family === "v1") {
      for (const product of PRODUCTS) {
        const left = some.filter((id) => !found.has(id));
        if (left.length > 0) keep(await call(["--method", "POST", "--path", `/adsApi/v1/query/${noun}`, "--header", "Content-Type=application/json"], { adProductFilter: { include: [product] }, [filter]: { include: left } }));
      }
    } else if (family === "sd" || (family === "sb" && /eywords$/.test(noun))) {
      keep(await call(["--method", "GET", "--path", `/${family}/${noun}`, "--query", `${key}Filter=${some.join(",")}`, "--query", "stateFilter=enabled,paused,archived", "--query", `count=${AT_ONCE}`]));
    } else if (MEDIA[`${family} ${noun}`] !== undefined) {
      const type = `application/vnd.${MEDIA[`${family} ${noun}`]}+json`;
      keep(await call(["--method", "POST", "--path", `/${family === "sb4" ? "sb/v4" : family}/${noun}/list`, "--header", `Content-Type=${type}`, "--header", `Accept=${type}`],
        { [filter]: { include: some }, stateFilter: { include: ["ENABLED", "PAUSED", "ARCHIVED"] } }));
    }
  }
  return found;
}

const EVENTS: Readonly<Partial<Record<Type, string>>> = { campaign: "CAMPAIGN", group: "AD_GROUP", ad: "AD", keyword: "KEYWORD", target: "PRODUCT_TARGETING", negative: "NEGATIVE_KEYWORD" };
const CHANGED: Readonly<Record<string, readonly string[]>> = { bid: ["BID_AMOUNT", "DEFAULT_BID_AMOUNT"], budget: ["BUDGET_AMOUNT"], state: ["STATUS"] };
const plain = (kind: string, value: unknown): unknown => { const state = text(value)?.toLowerCase(); return kind === "state" ? (STATES.includes(state ?? "") ? state : undefined) : amount(value); };

/** Amazon's own history of the changes, for what each value was: Products and Brands, asked by number, since it then answers by the same numbers. */
async function historyOf(call: Call, lines: readonly Line[]): Promise<ReadonlyMap<Line, Json>> {
  const found = new Map<Line, Json>(), times = lines.map((line) => Date.parse(line.at)), types = [...new Set(lines.map((line) => EVENTS[line.on.type]))];
  for (const type of types) {
    if (type === undefined) continue;
    const some = lines.filter((line) => EVENTS[line.on.type] === type), byCampaign = type !== "CAMPAIGN" && some.every((line) => line.on.campaignId !== undefined);
    const ids = [...new Set(some.map((line) => (byCampaign ? line.on.campaignId! : line.on.id!)))];
    for (const ten of chunks(ids, 10)) {
      let next: string | undefined;
      for (let page = 0; page < PAGES; page += 1) {
        const reply = await call(["--method", "POST", "--path", "/history", "--header", "Content-Type=application/json"], {
          fromDate: Math.min(...times) - MINUTE, toDate: Math.min(Date.now(), Math.max(...times) + 5 * MINUTE), count: 200, sort: { key: "DATE", direction: "ASC" },
          eventTypes: { [type]: byCampaign ? { parents: ten.map((campaignId) => ({ campaignId })) } : { eventTypeIds: ten } }, ...defined({ nextToken: next }),
        });
        const events = list(of(reply, "events"));
        for (const line of some) {
          const near = (event: Json): number => Math.abs((amount(event["timestamp"]) ?? 0) - Date.parse(line.at));
          const event = events.filter((one) => idOf(one["entityId"]) === line.on.id && one["entityType"] === type && CHANGED[line.kind]!.includes(String(one["changeType"])) && plain(line.kind, one["newValue"]) === line.to && near(one) <= 5 * MINUTE)
            .sort((a, b) => near(a) - near(b))[0];
          if (event !== undefined) found.set(line, event);
        }
        next = text(of(reply, "nextToken"));
        if (next === undefined || events.length === 0) break;
      }
    }
  }
  return found;
}

export async function ask(lines: readonly Line[], tools: Tools): Promise<ReadonlyMap<Line, Partial<Row>>> {
  const answers = new Map<Line, Partial<Row>>(), doors = new Map<string, Line[]>();
  const learn = (line: Line, more: Partial<Row>): void => { if (Object.keys(more).length > 0) answers.set(line, { ...answers.get(line), ...more }); };
  for (const line of lines) {
    const { origin, account } = tools.record(line);
    if (text(origin) === undefined) continue;
    const door = JSON.stringify([origin, account]);
    doors.set(door, [...(doors.get(door) ?? []), line]);
  }
  for (const [door, asked] of doors) {
    const [origin, account] = JSON.parse(door) as [string, unknown], scope = pairs(account).find(([name]) => /scope$/i.test(name))?.[1];
    // Without the ad account a change was made in there is nobody to ask.
    if (scope === undefined) continue;
    const call: Call = (args, body) => tools.cx(["--origin", origin, ...args, ...pairs(account).flatMap(([name, value]) => ["--header", `${name}=${value}`])], body);
    if (asked.some((line) => line.store === undefined)) {
      const profile = list(await call(["--method", "GET", "--path", "/v2/profiles"])).find((one) => idOf(one["profileId"]) === scope), info = profile?.["accountInfo"];
      const shop = defined({ store: text(of(info, "id")), storeName: text(of(info, "name")), market: text(of(info, "marketplaceStringId")), country: text(profile?.["countryCode"]), currency: text(profile?.["currencyCode"]) });
      for (const line of asked) if (line.store === undefined) learn(line, shop as Partial<Row>);
    }

    const acts = new Map(asked.map((line) => [line, actOf(tools.record(line))])), lists = new Map<string, Line[]>();
    for (const line of asked) {
      const act = acts.get(line);
      if (act === undefined || line.on.id === undefined || line.on.type === "other" || (line.on.name !== undefined && line.how !== "sent" && (line.on.type === "campaign" || line.on.campaignId !== undefined))) continue;
      const noun = line.on.type === "campaign" ? "campaigns" : act.noun, key = JSON.stringify([act.family === "sb" && noun === "campaigns" ? "sb4" : act.family, noun]);
      lists.set(key, [...(lists.get(key) ?? []), line]);
    }
    const now = new Map(asked.map((line) => [line, line.on]));
    for (const [key, some] of lists) {
      const [family, noun] = JSON.parse(key) as [Family, string], things = await listed(call, family, noun, [...new Set(some.map((line) => line.on.id!))]);
      for (const line of some) {
        const thing = things.get(line.on.id!);
        if (thing === undefined) continue;
        now.set(line, { ...line.on, ...onOf(NOUNS[noun]![0], thing) });
        if (line.how === "sent" && VALUES.includes(line.kind) && valuesOf(thing)[line.kind] === line.to) learn(line, { how: undefined });
      }
    }

    const unread = asked.filter((line) => isUnread(line) && acts.get(line)?.family !== "sd").map((line) => ({ ...line, on: now.get(line)!, was: line }));
    for (const [line, event] of await historyOf(call, unread)) {
      const from = plain(line.kind, event["previousValue"]), told = event["metadata"], own = (line as Line & { was: Line }).was;
      learn(own, { ...defined({ from }), ...(own.how === "sent" ? { how: undefined } : {}) });
      now.set(own, { ...defined({ name: text(of(told, "keyword") ?? of(told, "targetingExpression")), campaignId: idOf(of(told, "campaignId")) }), ...now.get(own)! });
    }

    // Last, the campaigns' names, once each thing's campaign is known.
    const homes = new Map<Family, Set<string>>();
    for (const line of asked) {
      const on = now.get(line)!, act = acts.get(line);
      if (act !== undefined && on.campaign === undefined && on.campaignId !== undefined) { const family = act.family === "sb" ? "sb4" : act.family; homes.set(family, (homes.get(family) ?? new Set()).add(on.campaignId)); }
    }
    const campaigns = new Map<string, Json>();
    for (const [family, ids] of homes) for (const [id, item] of await listed(call, family, "campaigns", [...ids])) campaigns.set(id, item);
    for (const line of asked) {
      const on = now.get(line)!, campaign = on.campaign ?? text(campaigns.get(on.campaignId ?? "")?.["name"]), whole = { ...on, ...defined({ campaign }) };
      if (JSON.stringify(whole) !== JSON.stringify(line.on)) learn(line, { on: whole });
    }
  }
  return answers;
}

export default function (pi: ExtensionAPI): void {
  // Amazon answers a change of an ad at once, so what is left to ask is asked at once too.
  pi.events.on(READERS, (data) => { (data as { readonly add: (reader: unknown) => void }).add({ source: "amazon-ads", kinds: ["bid", "budget", "state", "made", "other"], first: 0, read, open, ask }); });
}
