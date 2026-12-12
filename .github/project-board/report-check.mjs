// Fails when the App cannot write the report of failed deliveries
// (deliveries.mjs) in the REPORT_REPOSITORY of wrangler.toml. The deploy job
// (.github/workflows/project-board.yml) runs it after every push that passed
// CI, deployed or not:
//
//   BOARD_APP_ID=<id> BOARD_APP_PRIVATE_KEY="$(cat app-key.pem)" node .github/project-board/report-check.mjs
//
// The key is the Worker's GITHUB_APP_PRIVATE_KEY (PKCS#8). GitHub refuses
// secret names starting with GITHUB_, hence the BOARD_ prefix here.
import { checkReport } from "./deliveries.mjs";
import { wranglerVar } from "./vars.mjs";

process.exitCode = await checkReport({
  REPORT_REPOSITORY: wranglerVar("REPORT_REPOSITORY"),
  GITHUB_APP_ID: process.env.BOARD_APP_ID,
  GITHUB_APP_PRIVATE_KEY: process.env.BOARD_APP_PRIVATE_KEY,
}, (line) => console.log(line));
