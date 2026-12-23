import { contain } from "../runtime/contain.ts";
import { servePrograms } from "./serve-programs.ts";

servePrograms(async () => {
  const [{ answerProgram }, { loadProgram }] = await Promise.all([
    import("./program-runs.ts"),
    import("../runtime/printed-model.ts"),
  ]);
  // The program may be a link's code: once the engine has loaded, nothing reaching past the worker stays in its reach.
  contain(globalThis);

  return { answer: answerProgram, load: loadProgram };
});
