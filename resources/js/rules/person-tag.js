/**
 * The tag a line takes when a PERSON writes it: H — but M and S stay what they are (a skipped line stays skipped
 * when a person rewrites its words, and the mod's own words keep M). The socle's rule (`LineEditing.TagAfterPerson`),
 * held to resources/corpus/rules/line_edit.json (`tag_after_person`) and to term_edit.json (`write`).
 */
export const tagAfterPerson = (stored) => (stored === 'M' || stored === 'S' ? stored : 'H');

/**
 * The tag words take when a person saves them: `V` when they are the AI's proposal KEPT AS IT CAME (the machine wrote
 * them, the person saw them and accepted: what the A → V gesture records — decided by the user, 2026-11-22), else what a
 * person's writing takes (`tagAfterPerson`: H, M and S stay). A port of `LineEditing.TagOfWords`, held to line_edit.json
 * (`tag_of_words`). The core of the editors asks it for every pending edit (`tagOfEdit`): a retranslation staged in the
 * live editor, the word of a term the AI proposed.
 *
 * @param stored the tag of the line as the file holds it, or null when there is no line yet
 * @param proposal the AI's words, or null when none was proposed
 */
export function tagOfWords(stored, written, proposal) {
    const person = tagAfterPerson(stored);
    return person === 'H' && proposal !== null && proposal !== undefined && written === proposal ? 'V' : person;
}
