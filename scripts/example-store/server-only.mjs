// Next provides `server-only` itself; a script run by Node has to stand in for it.
import Module from "node:module";

const load = Module._load;
Module._load = function (request, ...rest) {
  return request === "server-only" ? {} : load.call(this, request, ...rest);
};
