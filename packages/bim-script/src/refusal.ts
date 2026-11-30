import { z } from "zod";

/** The kernel's refusal code and named element IDs, beside the original message. */
export const scriptRefusalSchema = z.object({
  kernel_code: z.string().min(1),
  element_ids: z.array(z.string()),
});

export interface ScriptRefusal {
  readonly kernel_code: string;
  readonly element_ids: readonly string[];
}

const kernelRefusals = new WeakMap<object, ScriptRefusal>();

type KernelRefusalData = { readonly code: string; readonly elementIds: readonly string[] };

/** The same data at check and run, using the kernel's own code and element IDs. */
export function kernelRefusalFields(error: KernelRefusalData): ScriptRefusal {
  return { kernel_code: error.code, element_ids: [...error.elementIds] };
}

/** Mark an error thrown by an edit that the kernel refused. */
export function markScriptRefusal<E extends Error>(error: E, refusal: KernelRefusalData): E {
  kernelRefusals.set(error, kernelRefusalFields(refusal));
  return error;
}

/** Read the kernel details from an error thrown by `ctx.edit()`. */
export function scriptRefusalOf(error: unknown): ScriptRefusal | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const refusal = kernelRefusals.get(error);
  return refusal && { kernel_code: refusal.kernel_code, element_ids: [...refusal.element_ids] };
}
