import Resolver from "@forge/resolver";
import { DEMO_NEW, DEMO_OLD } from "../demo/demoWave";
import { defaultWaveConfig, runAudit } from "../../engine";

const resolver = new Resolver();

resolver.define("getPanel", () => ({ ready: true }));

// Temporary (plan 2, Task 2 spike; Task 9 replaces it): the engine audits the bundled demo
// wave inside the function. `ms` is the time of the engine call alone.
resolver.define("spikeDemo", () => {
  const started = performance.now();
  const audit = runAudit(DEMO_OLD, DEMO_NEW, defaultWaveConfig());
  const ms = Math.round(performance.now() - started);
  return { wave_verdict: audit.wave_verdict, objects: audit.objects.length, ms };
});

export const handler = resolver.getDefinitions();
