/**
 * What a template takes from an entry, slot by slot: a key of `use` is a template's id, or the id, `:` and a list's
 * name; a slot of list L reads `T:L`, else `T`, else the entry's own words. `:` is in no id and in no list name, so
 * the first one splits. A port of `common/TemplateUses.cs`, held to resources/corpus/rules/template_uses.json.
 */
const own = Object.prototype.hasOwnProperty;

/** The key of `use` for a template's id and one of the lists its slots read. */
export const keyOf = (templateId, list) => `${templateId}:${list}`;

/** A key of `use` taken apart: the template and the list (null for the key of the whole template). */
export function templateOf(key) {
    const at = key.indexOf(':');
    return at < 0 ? { template: key, list: null } : { template: key.slice(0, at), list: key.slice(at + 1) };
}

/**
 * What the template takes in the slots of that list.
 *
 * @returns null (the entry's own words), a form id, or `{class: form id}`
 */
export function forEntry(line, templateId, list) {
    const use = line !== null && typeof line === 'object' && line.use !== null && typeof line.use === 'object' && !Array.isArray(line.use) ? line.use : null;
    if (use === null) return null;

    for (const key of [keyOf(templateId, list), templateId]) {
        if (own.call(use, key) && use[key] !== null && use[key] !== undefined) return use[key];
    }
    return null;
}
