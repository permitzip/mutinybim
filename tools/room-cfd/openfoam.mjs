// SPDX-License-Identifier: Apache-2.0
// Host only. Run with node --import tsx in an isolated Foundation v14 worker.
// Never accept dictionaries, paths, library names or solver options from a model.
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boxMesh } from "../../packages/bim-pack-mechanical/src/airflow/room-mesh.ts";

const exec = promisify(execFile);
const header = (object, kind = "dictionary") =>
  "FoamFile { version 2.0; format ascii; class " + kind + "; object " + object + "; }\n";
function field(object, kind, units, initial, inlet, outlet, wall) {
  return header(object,kind) + "dimensions [" + units + "];\ninternalField uniform " + initial +
    ";\nboundaryField { xMin { " + inlet + " } xMax { " + outlet +
    ' } "(yMin|yMax|zMin|zMax)" { ' + wall + " } }\n";
}

/** Constant-density laminar whole-face benchmark. No arbitrary case files or dynamic code. */
export async function solveBox(input, signal) {
  if (process.env.WM_PROJECT_VERSION !== "14") throw Error("Source the OpenFOAM Foundation 14 environment.");
  const { dimensionsM, originM, speedMps, iterations, spaceId, maxCellM, maxCells } = input;
  if (!Array.isArray(dimensionsM) || !Array.isArray(originM) ||
      dimensionsM.some(n => !Number.isFinite(n) || n < 0.01 || n > 100) ||
      !Number.isFinite(speedMps) || speedMps <= 0 || speedMps > 5 ||
      !Number.isInteger(iterations) || iterations < 1 || iterations > 500 || maxCells > 50000) {
    throw Error("Check dimensions, inlet speed, iteration and cell limits.");
  }
  const { mesh, refused } = boxMesh({ spaceId, maxCellM, maxCells }, originM, dimensionsM);
  if (!mesh) throw Error(refused);
  const cwd = await mkdtemp(join(tmpdir(),"mutiny-room-"));
  const run = async (tool) => (await exec(tool,[],{ cwd, signal, timeout: 90000, maxBuffer: 4 * 1024 * 1024 })).stdout;
  try {
    for (const folder of ["system","constant","0"]) await mkdir(join(cwd,folder));
    const u = "(" + speedMps + " 0 0)";
    const files = {
      "system/blockMeshDict": mesh.blockMeshDict,
      "system/controlDict": header("controlDict") + "application foamRun; solver incompressibleFluid; startFrom startTime; startTime 0; stopAt endTime; endTime " + iterations +
        "; deltaT 1; writeControl timeStep; writeInterval " + iterations + "; writeFormat ascii; writePrecision 10; runTimeModifiable false;\n",
      "constant/physicalProperties": header("physicalProperties") + "viscosityModel constant; nu [0 2 -1 0 0 0 0] 1.5e-5;\n",
      "constant/momentumTransport": header("momentumTransport") + "simulationType laminar;\n",
      "system/fvSchemes": header("fvSchemes") + [
        "ddtSchemes { default steadyState; }", "gradSchemes { default Gauss linear; }",
        "divSchemes { default Gauss linear; div(phi,U) bounded Gauss upwind; }",
        "laplacianSchemes { default Gauss linear corrected; }", "interpolationSchemes { default linear; }",
        "snGradSchemes { default corrected; }", "",
      ].join("\n"),
      "system/fvSolution": header("fvSolution") + [
        "solvers { p { solver PCG; preconditioner DIC; tolerance 1e-9; relTol 0.01; }",
        "U { solver smoothSolver; smoother symGaussSeidel; tolerance 1e-9; relTol 0.01; } }",
        "SIMPLE { nNonOrthogonalCorrectors 0; }",
        "relaxationFactors { fields { p 0.3; } equations { U 0.7; } }", "",
      ].join("\n"),
      "0/U": field("U","volVectorField","0 1 -1 0 0 0 0",u,"type fixedValue; value uniform " + u + ";","type zeroGradient;","type noSlip;"),
      "0/p": field("p","volScalarField","0 2 -2 0 0 0 0","0","type zeroGradient;","type fixedValue; value uniform 0;","type zeroGradient;"),
    };
    for (const [name, data] of Object.entries(files)) await writeFile(join(cwd,name),data);
    await run("blockMesh");
    const check = await run("checkMesh");
    if (!check.includes("Mesh OK.")) throw Error("OpenFOAM rejected the mesh.");
    const log = await run("foamRun");
    const velocity = await readFile(join(cwd,String(iterations),"U"),"utf8");
    const list = /internalField\s+nonuniform\s+List<vector>\s+\d+\s*\(([\s\S]*?)\)\s*;/.exec(velocity);
    const vectors = Array.from((list?.[1] ?? "").matchAll(/\(([^()]+)\)/g),m => m[1].trim().split(/\s+/).map(Number));
    if (vectors.length !== mesh.cells || vectors.some(v => v.length !== 3 || !v.every(Number.isFinite))) throw Error("Missing or invalid velocity cells.");
    const residuals = [...log.matchAll(/Solving for (\w+), Initial residual = ([^,]+), Final residual = ([^,]+)/g)];
    const initialResiduals = Object.fromEntries(residuals.map(m => [m[1],Number(m[2])]));
    if (!["Ux","Uy","Uz","p"].every(k => Number.isFinite(initialResiduals[k]))) throw Error("Missing numerical evidence.");
    return { spaceId, counts: mesh.counts, originM, dimensionsM, vectors, initialResiduals, iterations,
      warning: "Unqualified laminar benchmark. Review physical assumptions and convergence before use." };
  } finally {
    await rm(cwd,{ recursive: true, force: true });
  }
}
