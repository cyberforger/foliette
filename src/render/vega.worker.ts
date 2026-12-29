import { compile } from "vega-lite";
import { parse, View, loader } from "vega";
import { expressionInterpreter } from "vega-interpreter";

self.onmessage = async (e: MessageEvent<string>) => {
  let view: View | undefined;
  try {
    const spec = JSON.parse(e.data, (k, v) => {
      if (["url", "href", "__proto__", "prototype", "constructor"].includes(k))
        throw Error();
      return v;
    });
    const runtime = parse(compile(spec).spec, undefined, { ast: true });
    const local = loader();
    local.load = async () => {
      throw Error();
    };
    view = new View(runtime, {
      renderer: "none",
      loader: local,
      expr: expressionInterpreter,
    });
    self.postMessage(await view.toSVG());
  } catch {
    self.postMessage(null);
  } finally {
    view?.finalize();
  }
};
