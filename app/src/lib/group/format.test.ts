import { strict as assert } from "node:assert";
import { test } from "node:test";
import { lastLinePreview } from "./format.ts";

const at = "2026-10-13T18:00:00.000Z";

test("a wordless line previews what it carried", () => {
  assert.equal(
    lastLinePreview({ content: "", media: "photo", speakerName: "Sap", at }),
    "Sap: sent a photo",
  );
  assert.equal(
    lastLinePreview({ content: "", media: "link", speakerName: "Dawn", at }),
    "Dawn: sent a link",
  );
  assert.equal(
    lastLinePreview({ content: "", media: null, speakerName: null, at }),
    "",
  );
});

test("words win over what rode on them", () => {
  assert.equal(
    lastLinePreview({
      content: "look",
      media: "photo",
      speakerName: "Sap",
      at,
    }),
    "Sap: look",
  );
  assert.equal(
    lastLinePreview({ content: "same", speakerName: null, at }),
    "same",
  );
  assert.equal(lastLinePreview(null), "No messages yet");
});
