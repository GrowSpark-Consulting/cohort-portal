import { expect, test } from "vitest";
import { launchChecks, type LaunchFacts } from "../launch-checks";

const base: LaunchFacts = {
  env: {
    NEXT_PUBLIC_SITE_URL: "https://clients.example.com",
    NEXT_PUBLIC_SUPABASE_URL: "x",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "x",
    SUPABASE_SERVICE_ROLE_KEY: "x",
    RESEND_API_KEY: "x",
    EMAIL_FROM: "Grow Spark <a@example.com>",
    RAZORPAY_KEY_ID: "rzp_live_x",
    RAZORPAY_KEY_SECRET: "x",
    RAZORPAY_WEBHOOK_SECRET: "x",
    VERCEL_ENV: "production",
  },
  publishedTemplates: ["cohort", "consulting"],
  business: { legal_name: "Grow Spark Consulting", address: "Chennai", email: "a@example.com" },
  staffRoles: ["admin", "approver"],
  activePrograms: 3,
};
const failing = (f: LaunchFacts) => launchChecks(f).filter((c) => !c.ok).map((c) => c.label);

test("all green when ready", () => expect(failing(base)).toEqual([]));

test("test keys in production fail, live keys elsewhere fail", () => {
  expect(failing({ ...base, env: { ...base.env, RAZORPAY_KEY_ID: "rzp_test_x" } })).toEqual(["Razorpay keys"]);
  expect(failing({ ...base, env: { ...base.env, VERCEL_ENV: "preview" } })).toEqual(["Razorpay keys"]);
  expect(failing({ ...base, env: { ...base.env, VERCEL_ENV: "preview", RAZORPAY_KEY_ID: "rzp_test_x" } })).toEqual([]);
});

test("missing pieces are named", () => {
  expect(
    failing({ ...base, env: { ...base.env, NEXT_PUBLIC_SITE_URL: "http://localhost:3000", RESEND_API_KEY: "" }, publishedTemplates: ["cohort"], staffRoles: ["admin", "admin"] }),
  ).toEqual(["Portal web address", "Email for codes and signed copies", "Published agreement templates", "Staff accounts"]);
});
