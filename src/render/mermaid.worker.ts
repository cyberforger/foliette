// Keep parsing and graph layout off the reader thread. SVG is sanitized by the caller.
import { render } from "pele";

self.onmessage = ({
  data,
}: MessageEvent<{ source: string; idPrefix: string; fontFamily: string }>) => {
  try {
    const { source, idPrefix, fontFamily } = data;
    self.postMessage(
      render(source, {
        idPrefix,
        fontFamily,
        // Document directives override these defaults. Keep the authored direction.
        autoDirection: false,
        config: {
          flowchart: {
            wrappingWidth: 144,
            nodeSpacing: 48,
            rankSpacing: 44,
            curve: "step",
          },
        },
      }).svg,
    );
  } catch {
    self.postMessage(null);
  }
};
