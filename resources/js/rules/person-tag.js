/**
 * The tag a line takes when a PERSON writes it: H — but M and S stay what they are (a skipped line stays skipped
 * when a person rewrites its words, and the mod's own words keep M). The socle's rule (`LineEditing.TagAfterPerson`),
 * held to resources/corpus/rules/line_edit.json (`tag_after_person`) and to term_edit.json (`write`).
 */
export const tagAfterPerson = (stored) => (stored === 'M' || stored === 'S' ? stored : 'H');

/**
 * The tag words take when a person saves them: `A` when they are the AI's proposal KEPT AS IT CAME (the machine wrote
 * them, the person only accepted), else what a person's writing takes (`tagAfterPerson`: H, M and S stay). A port of
 * `LineEditing.TagOfWords`, held to line_edit.json (`tag_of_words`).
 *
 * ⚠ **Nothing calls it with a proposal yet.** The site writes H for a proposal kept as it came (the server forces it);
 * writing A is a decision of the user, not taken — so the window of a term proposes nothing (`proposeWord` has no
 * caller outside the corpus' cases) and this answers what it answers today. Whoever branches it takes that decision first.
 *
 * @param stored the tag of the line as the file holds it, or null when there is no line yet
 * @param proposal the AI's words, or null when none was proposed
 */
export function tagOfWords(stored, written, proposal) {
    const person = tagAfterPerson(stored);
    return person === 'H' && proposal !== null && proposal !== undefined && written === proposal ? 'A' : person;
}
