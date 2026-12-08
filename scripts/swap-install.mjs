// The swap install lives in src/lib/swapinstall.js (the app itself uses it for a release update); this keeps the
// scripts' import.
import Swap from "../src/lib/swapinstall.js";

export const swapInstall = Swap.swapInstall;
