import test from "node:test";
import assert from "node:assert/strict";
import { Room, cleanActivity, splitParagraphs } from "../lib/room.js";

const activity = { title: "T", focus: "Q?", text: "First paragraph here.\n\nSecond one is longer than the first.", tutorNotes: [{ p: 1, start: 0, end: 6, text: "Note" }] };

test("splits paragraphs on blank lines", () => {
  assert.deepEqual(splitParagraphs("a\nb\n\n c "), ["a b", "c"]);
});

test("think phase keeps notes private, discuss shares them", () => {
  const r = new Room({ code: "ABCD", activity });
  const a = r.addStudent("Amira"), b = r.addStudent("Chen");
  r.createThread(a.id, { p: 0, start: 0, end: 5, text: "Mine" });
  assert.equal(r.view({ role: "student", id: b.id }).threads.length, 0);
  assert.equal(r.view({ role: "student", id: a.id }).threads.length, 1);
  assert.equal(r.view({ role: "projector" }).threads.length, 0);
  assert.throws(() => r.reply(b.id, r.threads[0].id, "hi"), /Discuss/);
  r.setPhase("discuss");
  const v = r.view({ role: "student", id: b.id });
  assert.equal(v.threads.length, 1);
  assert.equal(v.threads[0].comments[0].name, "Amira");
  r.reply(b.id, r.threads[0].id, "Reply");
  assert.equal(r.threads[0].comments.length, 2);
});

test("tutor notes hidden from students until reveal; reveal is read-only", () => {
  const r = new Room({ code: "ABCD", activity });
  const a = r.addStudent("Amira");
  assert.equal(r.view({ role: "student", id: a.id }).activity.tutorNotes.length, 0);
  assert.equal(r.view({ role: "tutor" }).activity.tutorNotes.length, 1);
  r.setPhase("reveal");
  assert.equal(r.view({ role: "student", id: a.id }).activity.tutorNotes.length, 1);
  assert.throws(() => r.createThread(a.id, { p: 0, start: 0, end: 5, text: "x" }), /read-only/);
});

test("names hidden shows Student N to classmates and projector", () => {
  const r = new Room({ code: "ABCD", activity });
  const a = r.addStudent("Amira"), b = r.addStudent("Chen");
  r.setPhase("discuss");
  r.createThread(a.id, { p: 0, start: 0, end: 5, text: "x" });
  r.namesHidden = true;
  assert.equal(r.view({ role: "student", id: b.id }).threads[0].comments[0].name, "Student 1");
  assert.equal(r.view({ role: "student", id: a.id }).threads[0].comments[0].name, "You");
  assert.equal(r.view({ role: "tutor" }).threads[0].comments[0].name, "Amira");
  r.namesHidden = false;
  assert.equal(r.view({ role: "projector" }).threads[0].comments[0].name, "Student 1");
});

test("selection is trimmed and validated", () => {
  const r = new Room({ code: "ABCD", activity });
  const a = r.addStudent("A");
  const t = r.createThread(a.id, { p: 0, start: 5, end: 16, text: "x" });
  assert.equal(t.quote, "paragraph");
  assert.throws(() => r.createThread(a.id, { p: 9, start: 0, end: 2, text: "x" }));
  assert.throws(() => r.createThread(a.id, { p: 0, start: 0, end: 999, text: "x" }));
});

test("only own comments can be deleted; empty thread disappears", () => {
  const r = new Room({ code: "ABCD", activity });
  const a = r.addStudent("A"), b = r.addStudent("B");
  r.setPhase("discuss");
  const t = r.createThread(a.id, { p: 0, start: 0, end: 5, text: "x" });
  assert.throws(() => r.deleteComment(b.id, t.id, t.comments[0].id));
  r.deleteComment(a.id, t.id, t.comments[0].id);
  assert.equal(r.threads.length, 0);
});

test("snapshot restores students, tokens and threads", () => {
  const r = new Room({ code: "ABCD", activity });
  const a = r.addStudent("A");
  r.setPhase("discuss");
  r.createThread(a.id, { p: 1, start: 0, end: 6, text: "x" });
  const back = Room.restore(JSON.parse(JSON.stringify(r.snapshot())));
  assert.equal(back.phase, "discuss");
  assert.equal(back.student(a.id).token, a.token);
  assert.equal(back.threads.length, 1);
  assert.equal(back.addStudent("B").num, 2);
});

test("cleanActivity drops bad tutor notes", () => {
  const a = cleanActivity({ text: "abc def", tutorNotes: [{ p: 0, start: 0, end: 3, text: "ok" }, { p: 0, start: 2, end: 99, text: "bad" }] });
  assert.equal(a.tutorNotes.length, 1);
  assert.throws(() => cleanActivity({ text: "  " }));
});

test("a session can hold several texts, each with its own phase and threads", () => {
  const second = { title: "Second", text: "Another text to read.\n\nWith two paragraphs." };
  const r = new Room({ code: "ABCD", activities: [activity, second], className: "Week 1" });
  const a = r.addStudent("Amira");
  r.createThread(a.id, { p: 0, start: 0, end: 5, text: "On text one" });
  r.setPhase("discuss");
  r.switchTo(1);
  let v = r.view({ role: "student", id: a.id });
  assert.equal(v.activity.title, "Second");
  assert.equal(v.phase, "think");
  assert.equal(v.threads.length, 0);
  assert.deepEqual(v.activities.map((x) => x.title), ["T", "Second"]);
  r.createThread(a.id, { p: 1, start: 0, end: 4, text: "On text two" });
  const i = r.addActivity({ title: "Third", text: "Third text." });
  assert.equal(i, 2);
  assert.throws(() => r.switchTo(7), /not in this session/);
  const back = Room.restore(JSON.parse(JSON.stringify(r.snapshot())));
  assert.equal(back.slots.length, 3);
  assert.equal(back.className, "Week 1");
  back.switchTo(0);
  assert.equal(back.phase, "discuss");
  assert.equal(back.threads[0].comments[0].text, "On text one");
  back.switchTo(1);
  assert.equal(back.threads[0].comments[0].text, "On text two");
});
