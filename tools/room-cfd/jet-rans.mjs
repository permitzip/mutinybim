// SPDX-License-Identifier: Apache-2.0
// Host-owned Foundation 14 dictionaries. No dictionary fragments from the study.
export const foamHeader = (object, kind="dictionary") =>
  `FoamFile { version 2.0; format ascii; class ${kind}; object ${object}; }\n`;

// Area-averaged room inlets include slow flows below measured diffuser
// ranges. Keep their k at least the RAS floor, including near closure.
const kMin = 1e-5;
export function inletTurbulence({ velocityMps, turbulenceIntensity, lengthScaleM },areaAverage=false) {
  if (!Array.isArray(velocityMps) || velocityMps.length !== 3 || !Array.from(velocityMps).every(Number.isFinite) ||
      !Number.isFinite(turbulenceIntensity) || turbulenceIntensity < 0.001 || turbulenceIntensity > 0.5 ||
      !Number.isFinite(lengthScaleM) || lengthScaleM < 1e-5 || lengthScaleM > 2) {
    throw Error("Check the jet velocity, turbulence intensity fraction and length scale in meters.");
  }
  const speed = Math.hypot(...velocityMps);
  if ((areaAverage!==true && speed<0.01) || speed>50) throw Error("Check the discharge speed for this turbulence model.");
  const k = Math.max(areaAverage===true ? kMin : 0,1.5*(speed*turbulenceIntensity)**2);
  return { k, epsilon: 0.09**0.75*k**1.5/lengthScaleM };
}

/** Positive low background turbulence in initially still air and any reversed outlet flow. */
export function jetRans({ supplies, returns, walls, symmetry = [], wedges = [], empty = [], areaAverage = false }) {
  const names = [...supplies.map(s => s.name),...returns,...walls,...symmetry,...wedges,...empty];
  if (!supplies.length || !returns.length || new Set(names).size !== names.length ||
      names.some(n => typeof n !== "string" || !/^[a-zA-Z][a-zA-Z0-9]{0,31}$/.test(n))) {
    throw Error("Use unique, generated inlet, outlet and wall patch names.");
  }
  const inlets = supplies.map(p => p.flowM3s===0 ? null : inletTurbulence(p,areaAverage));
  const files = {
    "constant/momentumTransport": foamHeader("momentumTransport")+
      `simulationType RAS; RAS { model realizableKE; turbulence on; kMin ${kMin}; }`,
  };
  for (const [field,units,initial,wallType] of [
    ["k","turbulentKineticEnergy",1e-4,"kqRWallFunction"],
    ["epsilon","turbulentEpsilon",1e-5,"epsilonWallFunction"],
    ["nut","turbulentViscosity",0,"nutkWallFunction"],
    ["alphat","dynamicDiffusivity",0,"compressible::alphatWallFunction"],
  ]) {
    const calculated = "type calculated; value uniform 0;";
    const boundaries = [
      ...supplies.map(({name},i) => [name,!initial ? calculated : inlets[i]===null ? "type zeroGradient;" :
        "type fixedValue; value uniform "+inlets[i][field]+";"]),
      ...returns.map(n => [n,initial ? `type inletOutlet; inletValue uniform ${initial}; value uniform ${initial};` : calculated]),
      ...walls.map(n => [n,`type ${wallType}; value uniform ${initial};`]),
      ...symmetry.map(n => [n,"type zeroGradient;"]),
      ...wedges.map(n => [n,"type wedge;"]),
      ...empty.map(n => [n,"type empty;"]),
    ];
    files["0/"+field] = foamHeader(field,"volScalarField")+
      `dimensions [${units}];\ninternalField uniform ${initial};\nboundaryField {\n`+
      boundaries.map(([name,entry]) => name+" { "+entry+" }").join("\n")+"\n}\n";
  }
  return {
    files,
    divSchemes: "div(phi,k) Gauss upwind; div(phi,epsilon) Gauss upwind;",
    solvers: '"(k|epsilon).*" { solver PBiCGStab; preconditioner DILU; tolerance 1e-10; relTol 0; }',
  };
}

/** Verify all transport solves and return just the final step for wall measurements. */
export function verifyRans(log,{steps,room=false}={}) {
  const timeLine = /^Time[ \t]*=[ \t]*(.*)$/;
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
  const transport = /^(?:(\S+:)[ \t]+)?Solving for (k|epsilon), Initial residual = (\S+), Final residual = (\S+), No Iterations (\d+)$/;
  let count = 0, lastTime, lastIndex, selected = false;
  const solved = new Set();
  for (const row of log.matchAll(/^.+$/gm)) {
    const line = row[0].trim();
    if (line.startsWith("Selecting RAS turbulence model ")) {
      if (count || line!=="Selecting RAS turbulence model realizableKE") {
        throw Error("Unexpected turbulence model selection.");
      }
      selected = true;
      continue;
    }
    const time = timeLine.exec(line);
    if (time) {
      if (!selected || (count && solved.size!==2)) throw Error("Missing realizable k-epsilon solution evidence.");
      const value = time[1].endsWith("s") ? time[1].slice(0,-1).trimEnd() : time[1];
      const current = Number(value);
      if (!decimal.test(value) || !Number.isFinite(current) || (lastTime!==undefined && current<=lastTime)) {
        throw Error("Invalid or non-increasing turbulence time.");
      }
      lastTime = current;
      lastIndex = row.index;
      count++;
      solved.clear();
      continue;
    }
    if (!/\bSolving[ \t]+for[ \t]+(?:k|epsilon)\b/.test(line)) continue;
    const match = transport.exec(line);
    if (!count || !match) throw Error("Incomplete turbulence solve.");
    const [,solver,field,before,after,iterations] = match;
    if (![before,after].every(v => decimal.test(v) && Number.isFinite(Number(v)) && Number(v)>=0) ||
        !Number.isSafeInteger(Number(iterations))) {
      throw Error("Invalid realizable k-epsilon solution evidence.");
    }
    // Jets may have several correctors. Room steps require one converged solve per field.
    if (room && (!solver || solved.has(field) || Number(after)>1e-10 || Number(iterations)>=1000)) {
      throw Error("Turbulence equation failed to converge.");
    }
    solved.add(field);
  }
  if (!count || solved.size!==2 || ((room || steps!==undefined) && count!==steps)) {
    throw Error("Incomplete turbulence history.");
  }
  return log.slice(lastIndex);
}
