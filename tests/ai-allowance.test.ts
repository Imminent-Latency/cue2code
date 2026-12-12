import { test } from "node:test";
import assert from "node:assert/strict";
import { GET as getAllowance } from "../app/api/agent/allowance/route";
import {
  allowanceTone,
  meterFigures,
  meterText,
  normalizeAiAllowance,
  resetLabel,
  summarizeAiAllowance,
} from "../lib/ai-allowance";
import { withPlatformContext, type PlatformContext } from "../lib/platform";

const hostContext = (extra: Partial<PlatformContext>): PlatformContext => ({
  requestAuthorized: () => {},
  ...extra,
});
const request = () => new Request("http://localhost/api/agent/allowance");

test("a host's allowance report keeps only meters that can be shown", () => {
  assert.equal(normalizeAiAllowance(undefined), null);
  assert.equal(normalizeAiAllowance(null), null);
  assert.equal(normalizeAiAllowance({ meters: [] }), null);
  assert.equal(normalizeAiAllowance({ meters: "requests" }), null);
  // A limit of zero means the host sets no limit, so there is nothing to measure against.
  assert.equal(
    normalizeAiAllowance({
      meters: [{ id: "requests", unit: "requests", used: 4, limit: 0 }],
    }),
    null,
  );
  assert.deepEqual(
    normalizeAiAllowance({
      meters: [
        { id: "requests", unit: "requests", used: 12.9, limit: 200 },
        { id: "tokens", unit: "tokens", used: -1, limit: 2_000_000 },
        { id: "", unit: "calls", used: 1, limit: 2 },
        { id: "calls", unit: "calls", used: "3", limit: 9 },
        { id: "spend", unit: "credits", used: 0, limit: Number.POSITIVE_INFINITY },
        null,
      ],
      resetsAt: 1_800_000_000_000,
      note: "ignored",
    }),
    {
      meters: [{ id: "requests", unit: "requests", used: 12, limit: 200 }],
      resetsAt: 1_800_000_000_000,
    },
  );
  assert.deepEqual(
    normalizeAiAllowance({
      meters: [{ id: "requests", unit: "requests", used: 1, limit: 2 }],
      resetsAt: "soon",
    }),
    { meters: [{ id: "requests", unit: "requests", used: 1, limit: 2 }] },
  );
});

test("the summary follows the fullest meter and reads 100% only at a limit", () => {
  const meter = (used: number, limit: number, id = "requests") => ({
    id,
    unit: id,
    used,
    limit,
  });
  const percent = (used: number, limit: number) =>
    summarizeAiAllowance({ meters: [meter(used, limit)] }).percent;
  assert.equal(percent(0, 200), 0);
  assert.equal(percent(1, 2_000_000), 1);
  assert.equal(percent(72, 200), 36);
  assert.equal(percent(1_999_999, 2_000_000), 99);
  assert.equal(percent(200, 200), 100);
  assert.equal(percent(260, 200), 100);

  const summary = summarizeAiAllowance({
    meters: [meter(40, 200), meter(1_700_000, 2_000_000, "tokens")],
    resetsAt: 5,
  });
  assert.equal(summary.percent, 85);
  assert.equal(summary.tone, "warn");
  assert.deepEqual(
    summary.meters.map((entry) => entry.percent),
    [20, 85],
  );
  assert.equal(summary.resetsAt, 5);

  assert.equal(allowanceTone(79), "ok");
  assert.equal(allowanceTone(80), "warn");
  assert.equal(allowanceTone(99), "warn");
  assert.equal(allowanceTone(100), "full");
});

test("allowance figures and reset times read as plain text", () => {
  const meter = { id: "tokens", unit: "tokens", used: 1_204_113, limit: 2_000_000 };
  assert.equal(meterFigures(meter), "1,204,113 of 2,000,000");
  assert.equal(meterText(meter), "1,204,113 of 2,000,000 tokens");
  assert.equal(
    meterText({ id: "requests", unit: "requests", used: 260, limit: 200 }),
    "200 of 200 requests",
  );

  const now = 1_800_000_000_000;
  const minute = 60_000;
  assert.equal(resetLabel(undefined, now), null);
  assert.equal(resetLabel(now - minute, now), "Resets in under a minute");
  assert.equal(resetLabel(now + 20_000, now), "Resets in under a minute");
  assert.equal(resetLabel(now + minute, now), "Resets in 1 minute");
  assert.equal(resetLabel(now + 41 * minute, now), "Resets in 41 minutes");
  assert.equal(resetLabel(now + 60 * minute, now), "Resets in 1 hour");
  assert.equal(resetLabel(now + 5.4 * 60 * minute, now), "Resets in 5 hours");
  assert.equal(resetLabel(now + 24 * 60 * minute, now), "Resets in 24 hours");
});

test("fractional credits keep their precision and preview meters remain informational", () => {
  const allowance = normalizeAiAllowance({
    preview: true,
    meters: [
      { id: "sessions", unit: "practice sessions", used: 5, limit: 5 },
      {
        id: "credits", unit: "AI credits", used: 3.125, limit: 100,
        fractionDigits: 2, description: "Extra help outside a practice session.",
      },
    ],
  });
  assert.ok(allowance);
  assert.equal(allowance.preview, true);
  assert.equal(allowance.meters[1].used, 3.125);
  assert.equal(allowance.meters[1].description, "Extra help outside a practice session.");
  assert.equal(meterText(allowance.meters[1]), "3.12 of 100 AI credits");
  assert.equal(meterFigures({ ...allowance.meters[1], used: 0.005 }), "<0.01 of 100");
  assert.equal(meterFigures({ ...allowance.meters[0], used: 8 }, true), "8 of 5");
  assert.equal(summarizeAiAllowance(allowance).percent, 100);
  assert.equal(summarizeAiAllowance(allowance).tone, "ok");
});

test("the allowance route reports nothing unless a host meters AI", async () => {
  await withPlatformContext(undefined, async () => {
    const response = await getAllowance(
      new Request("http://127.0.0.1:4318/api/agent/allowance", {
        headers: { host: "127.0.0.1:4318" },
      }),
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { allowance: null });
    // Without a host the app answers only its own machine.
    assert.equal((await getAllowance(request())).status, 400);
  });
  await withPlatformContext(hostContext({}), async () => {
    assert.deepEqual(await (await getAllowance(request())).json(), {
      allowance: null,
    });
  });
  await withPlatformContext(
    hostContext({ readAiAllowance: () => null }),
    async () => {
      assert.deepEqual(await (await getAllowance(request())).json(), {
        allowance: null,
      });
    },
  );
});

test("the allowance route returns a host's reading after checking it", async () => {
  await withPlatformContext(
    hostContext({
      readAiAllowance: async () => ({
        meters: [
          { id: "requests", unit: "requests", used: 72, limit: 200 },
          { id: "tokens", unit: "tokens", used: 5, limit: 0 },
        ],
        resetsAt: 1_800_000_000_000,
      }),
    }),
    async () => {
      const response = await getAllowance(request());
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        allowance: {
          meters: [{ id: "requests", unit: "requests", used: 72, limit: 200 }],
          resetsAt: 1_800_000_000_000,
        },
      });
    },
  );
});

test("the allowance route answers only requests the host authorizes", async () => {
  let reads = 0;
  await withPlatformContext(
    hostContext({
      requestAuthorized: () => {
        throw Object.assign(new Error("Sign in to continue."), { status: 401 });
      },
      readAiAllowance: () => {
        reads += 1;
        return { meters: [{ id: "requests", unit: "requests", used: 1, limit: 2 }] };
      },
    }),
    async () => {
      const response = await getAllowance(request());
      assert.equal(response.status, 401);
      assert.equal(reads, 0);
    },
  );
});
