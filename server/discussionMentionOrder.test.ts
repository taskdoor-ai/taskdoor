import assert from "node:assert/strict";
import test from "node:test";
import { orderDiscussionMentionPeople } from "../src/features/tasks/discussion/lib/discussion-mention-order.ts";

test("讨论 @ 候选成员按负责人、参与人、其余组织成员顺序平铺并去重", () => {
  const ordered = orderDiscussionMentionPeople({
    memberIds: ["org-1", "part-2", "org-2", "owner", "part-1", "org-3"],
    ownerId: "owner",
    participantIds: ["part-1", "owner", "part-2", "part-1"],
  });

  assert.deepEqual(ordered, ["owner", "part-1", "part-2", "org-1", "org-2", "org-3"]);
});

test("无负责人或无参与人时保持其余组织成员原顺序，且不混入无效成员", () => {
  const ordered = orderDiscussionMentionPeople({
    memberIds: ["org-1", "org-2", "org-3"],
    ownerId: "removed-owner",
    participantIds: ["invited-member", "org-3", ""],
  });

  assert.deepEqual(ordered, ["org-3", "org-1", "org-2"]);

  assert.deepEqual(
    orderDiscussionMentionPeople({ memberIds: ["org-1", "org-2"] }),
    ["org-1", "org-2"],
  );
});
