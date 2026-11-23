import Resolver from "@forge/resolver";
import { DEMO_NEW, DEMO_OLD } from "../demo/demoWave";
import { defaultWaveConfig, runAudit } from "../../engine";
import { COST_SHAPE_IDS } from "./costShapes";
import { runDiag, type DiagContext } from "./diag";

const resolver = new Resolver();

// Temporary until Task 9: `dev` and `costShapes` drive the panel's temporary diagnostic controls of Task 8.
resolver.define("getPanel", ({ context }) => {
  const dev = (context as DiagContext | undefined)?.environmentType === "DEVELOPMENT";
  return { ready: true, dev, costShapes: dev ? COST_SHAPE_IDS : [] };
});

// Temporary (plan 2, Task 2 spike; Task 9 replaces it): the engine audits the bundled demo
// wave inside the function. `ms` is the time of the engine call alone.
resolver.define("spikeDemo", () => {
  const started = performance.now();
  const audit = runAudit(DEMO_OLD, DEMO_NEW, defaultWaveConfig());
  const ms = Math.round(performance.now() - started);
  return { wave_verdict: audit.wave_verdict, objects: audit.objects.length, ms };
});

// Development only (ruling F28): always defined, refuses outside DEVELOPMENT (diag.ts).
resolver.define("diag", ({ payload, context }) => runDiag(payload, context as DiagContext | undefined));

export const handler = resolver.getDefinitions();
