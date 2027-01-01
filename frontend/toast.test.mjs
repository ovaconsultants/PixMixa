import assert from "node:assert/strict";
import test from "node:test";
import { dismissToast, getToasts, toast } from "./toast.js";

test("only errors and validation warnings appear for at least ten seconds", async () => {
  toast.success("Saved.");
  toast.info("Working.");
  assert.equal(getToasts().length, 0);

  toast.error("Request failed.");
  toast.warning("Choose a valid image.");
  assert.deepEqual(
    getToasts().map(({ type, duration }) => [type, duration]),
    [
      ["warning", 10000],
      ["error", 10000],
    ],
  );

  const count = getToasts().length;
  toast.error("Request failed.");
  assert.equal(getToasts().length, count);

  for (const { id } of getToasts()) dismissToast(id);
  await new Promise((resolve) => setTimeout(resolve, 240));
});
