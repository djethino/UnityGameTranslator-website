/**
 * The tag a line takes when a PERSON writes it: H — but M and S stay what they are (a skipped line stays skipped
 * when a person rewrites its words, and the mod's own words keep M). The socle's rule (`LineEditing.TagAfterPerson`),
 * held to resources/corpus/rules/line_edit.json (`tag_after_person`) and to term_edit.json (`write`).
 */
export const tagAfterPerson = (stored) => (stored === 'M' || stored === 'S' ? stored : 'H');
