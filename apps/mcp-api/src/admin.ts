// Admin commands until payments exist. Run from apps/mcp-api with the same EDIGATOR_HOME as the server:
//   node src/admin.ts plan <email> <free|pro|team|enterprise>   change a customer's plan
//   node src/admin.ts waitlist                                   print the waitlist as CSV
import { PLANS, setPlan, waitlist, type PlanId } from "./accounts.ts";

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "plan") {
  const [email, plan] = args;
  if (!email || !(plan in PLANS)) { console.error(`usage: node src/admin.ts plan <email> <${Object.keys(PLANS).join("|")}>`); process.exit(2); }
  if (!setPlan(email, plan as PlanId)) { console.error(`no account for ${email}`); process.exit(1); }
  console.log(`${email} is now on ${PLANS[plan as PlanId].title}`);
} else if (cmd === "waitlist") {
  console.log("email,plan,joined");
  for (const w of waitlist() as { email: string; plan: string; at: number }[]) console.log(`${w.email},${w.plan},${new Date(w.at).toISOString()}`);
} else {
  console.error("usage: node src/admin.ts plan <email> <plan> | waitlist");
  process.exit(2);
}
