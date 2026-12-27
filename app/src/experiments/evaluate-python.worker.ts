import { loadPyodide } from "pyodide";
import { contain } from "../runtime/contain.ts";
import { pythonIndexUrl, pythonWheelUrl } from "../runtime/python-files.ts";
import { expectFailedDownloads, pythonStartFailure } from "../runtime/python-start.ts";
import { createPythonPrograms } from "../runtime/python-program.ts";
import { servePrograms } from "./serve-programs.ts";

expectFailedDownloads(self);

servePrograms(async () => {
  const [{ answerProgram }, pyodide] = await Promise.all([
    import("./program-runs.ts"),
    loadPyodide({ indexURL: pythonIndexUrl() }).then(async (loaded) => {
      await loaded.loadPackage(pythonWheelUrl());

      return loaded;
    }),
  ]).catch((error: unknown) => {
    throw new Error(pythonStartFailure(error), { cause: error });
  });
  const load = createPythonPrograms(pyodide);
  // The program may be a link's code, which `import js` would otherwise give the site's storage and the network.
  contain(globalThis);

  // A search asks for many runs of one program, whose module is loaded once.
  const loaded = new Map<string, ReturnType<typeof load>>();

  return {
    answer: answerProgram,
    load: (source) => {
      const known = loaded.get(source);
      if (known !== undefined) {
        return known;
      }
      const program = load(source);
      loaded.set(source, program);

      return program;
    },
  };
});
