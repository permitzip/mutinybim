// SPDX-License-Identifier: Apache-2.0
// Server-only bridge to an operator-installed Linux worker. Do not inherit
// web credentials, release paths, the operator key or user-supplied options.
import { fork } from "node:child_process";
import { dirname, resolve } from "node:path";
import type { ModelState } from "@permitzip/bim-kernel";

export interface Intent { modelId: string; revision: number; spaceId: string }
export interface StudyTask { model: ModelState; intent: Intent; openings?: unknown; approval?: string }
export type RunWorker = (task: StudyTask, signal: AbortSignal) => Promise<unknown>;

export function studyWorker(entry: string): RunWorker {
  const env: NodeJS.ProcessEnv = { PYTHONDONTWRITEBYTECODE:"1" };
  for (const key of ["PATH","LD_LIBRARY_PATH","PYTHONPATH","WM_PROJECT_VERSION","WM_PROJECT_DIR","WM_OPTIONS",
    "FOAM_LIBBIN","FOAM_APPBIN","FOAM_ETC","FOAM_EXT_LIBBIN","FOAM_RUN","WM_PRECISION_OPTION","WM_LABEL_SIZE"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return (task,signal)=>new Promise<unknown>((accept,reject)=>{
    signal.throwIfAborted();
    const child = fork(entry,[],{
      cwd:resolve(dirname(entry),"../.."), execArgv:["--import","tsx"],
      detached:true, stdio:["ignore","ignore","ignore","ipc"], env,
    });
    const stop = () => {
      if (!child.pid || child.exitCode!==null || child.signalCode!==null) return;
      try { process.kill(-child.pid,"SIGKILL"); } catch { /* Already exited. */ }
    };
    const fail = () => {
      stop();
      reject(Error("Room worker unavailable."));
    };
    signal.addEventListener("abort",fail,{once:true});
    child.once("error",fail);
    child.once("message",accept);
    child.once("exit",()=>{
      signal.removeEventListener("abort",fail);
      reject(Error("Room worker stopped before responding."));
    });
    child.send(task,err=>{ if (err) fail(); });
  });
}
