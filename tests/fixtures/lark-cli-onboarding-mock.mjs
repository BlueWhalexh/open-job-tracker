import { existsSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const statePath = process.env.LARK_MOCK_STATE;
if (!statePath) throw new Error("LARK_MOCK_STATE is required");
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { profile: false, authorized: false };
const save = () => writeFileSync(statePath, JSON.stringify(state));

if (args.includes("config") && args.includes("init")) {
  process.stdout.write("https://open.feishu.cn/page/cli?mock=jobtracker-profile\n");
  setTimeout(() => { state.profile = true; save(); process.exit(0); }, 250);
} else if (args.includes("profile") && args.includes("list")) {
  process.stdout.write(JSON.stringify(state.profile ? [{ name: "jobtracker" }] : []));
} else if (args.includes("auth") && args.includes("status")) {
  process.stdout.write(JSON.stringify({ available: true, verified: state.authorized, identities: { user: { available: state.authorized, status: state.authorized ? "active" : "inactive" } } }));
} else if (args.includes("auth") && args.includes("login") && args.includes("--no-wait")) {
  process.stdout.write(JSON.stringify({ ok: true, verification_url: "https://accounts.feishu.cn/device?mock=jobtracker-auth", device_code: "native-onboarding-device" }));
} else if (args.includes("auth") && args.includes("login") && args.includes("--device-code")) {
  setTimeout(() => { state.authorized = true; save(); process.stdout.write(JSON.stringify({ ok: true })); }, 250);
} else if (args.includes("+url-resolve")) {
  process.stdout.write(JSON.stringify({ ok: true, data: { base_token: "bas_onboarding", table_id: "tbl_onboarding" } }));
} else if (args.includes("+base-create")) {
  state.baseCreated = true;
  save();
  process.stdout.write(JSON.stringify({ ok: true, data: { base: { base_token: "bas_onboarding", url: "https://example.feishu.cn/base/bas_onboarding" } } }));
} else if (args.includes("+table-list")) {
  process.stdout.write(JSON.stringify({ ok: true, data: { tables: [{ id: "tbl_onboarding", name: "职位记录" }] } }));
} else if (args.includes("+field-list")) {
  process.stdout.write(JSON.stringify({ ok: true, data: { items: [{ name: "公司" }, { name: "职位" }] } }));
} else if (args.includes("+field-create")) {
  process.stdout.write(JSON.stringify({ ok: true, data: { field: { name: "created" } } }));
} else {
  process.stdout.write(JSON.stringify({ ok: false, error: { message: `unsupported onboarding mock: ${args.join(" ")}` } }));
}
