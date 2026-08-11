const args = process.argv.slice(2);
let payload;
if (args.includes("profile") && args.includes("list")) {
  payload = [{ name: "jobtracker", active: false }];
} else if (args.includes("auth") && args.includes("status")) {
  payload = { available: true, verified: true, identities: { user: { available: true, status: "active", userName: "E2E 用户" } } };
} else if (args.includes("+url-resolve")) {
  payload = { ok: true, data: { base_token: "bas_e2e", table_id: "tbl_e2e" } };
} else if (args.includes("+base-create")) {
  payload = { ok: true, data: { base: { base_token: "bas_created", url: "https://example.feishu.cn/base/bas_created" } } };
} else if (args.includes("+table-list")) {
  payload = { ok: true, data: { tables: [{ id: "tbl_created", name: "职位记录" }] } };
} else if (args.includes("+field-list")) {
  payload = { ok: true, data: { items: [{ name: "公司" }, { name: "职位" }] } };
} else if (args.includes("+field-create")) {
  payload = { ok: true, data: { field: { name: "created" } } };
} else if (args.includes("+record-upsert")) {
  payload = { ok: true, data: { record: { [args.includes("--record-id") ? "update" : "create"]: {} }, [args.includes("--record-id") ? "updated" : "created"]: true } };
} else if (args.includes("+record-search")) {
  payload = { ok: true, data: { record_id_list: ["rec_cli_e2e"], data: [["local-id"]] } };
} else if (args.includes("--no-wait")) {
  payload = { ok: true, verification_url: "https://accounts.feishu.cn/device", device_code: "device-e2e-code" };
} else if (args.includes("--device-code")) {
  payload = { ok: true, data: { authorized: true } };
} else {
  payload = { ok: false, error: { message: `unsupported mock command: ${args.join(" ")}` } };
}
process.stdout.write(JSON.stringify(payload));
