/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { uploadFile } from "../client/upload";

const file = new File(["hello"], "notes.pdf");
const id = "48821acc-23ca-4db4-980f-336972cc63ab";
const target = { id, url: "/upload", headers: { "content-type": "application/octet-stream" } };
const base = "/api/models/demo/uploads";
const send = jest.fn();
const open = jest.fn();
const header = jest.fn();

class UploadRequest {
  upload = {};
  open = open;
  setRequestHeader = header;
  status = 201;
  onload?: () => void;
  onloadend?: () => void;
  send(data: File) {
    send(data);
    this.onload?.();
    this.onloadend?.();
  }
}

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, { XMLHttpRequest: UploadRequest });
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, "XMLHttpRequest");
  jest.restoreAllMocks();
});

test("a malformed upload target never reaches storage", async () => {
  jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ ...target, headers: { bad: 1 } }));
  await expect(uploadFile("demo", file, new AbortController().signal)).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test("an upload commits the returned id and accepts additional server fields", async () => {
  const post = jest.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ ...target, extra: true }))
    .mockResolvedValueOnce(Response.json({ id }));
  await expect(uploadFile("demo", file, new AbortController().signal)).resolves.toBe(id);
  expect(open).toHaveBeenCalledWith("PUT", target.url);
  expect(header).toHaveBeenCalledWith("content-type", "application/octet-stream");
  expect(send).toHaveBeenCalledWith(file);
  expect(post.mock.calls.map(call => call[0])).toEqual([base, base + "/" + id + "/commit"]);
});

test("a mismatched commit receipt triggers the conditional cancel", async () => {
  const post = jest.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(target))
    .mockResolvedValueOnce(Response.json({ id: "different" }))
    .mockResolvedValueOnce(Response.json({ cancelled: true }));
  await expect(uploadFile("demo", file, new AbortController().signal)).rejects.toThrow();
  expect(post.mock.calls.map(call => call[0])).toEqual([base, base + "/" + id + "/commit", base + "/" + id + "/cancel"]);
});
