import Resolver from "@forge/resolver";

const resolver = new Resolver();

resolver.define("getPanel", () => ({ ready: true }));

export const handler = resolver.getDefinitions();
