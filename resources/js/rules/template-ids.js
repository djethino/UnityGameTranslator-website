/**
 * The identifier of a template, DERIVED from its key: `t` and the first 12 hexadecimal digits (lower
 * case) of the SHA-256 of the key in UTF-8. A port of `common/TemplateIds.cs` and of
 * app/Support/TemplateIds.php, held to resources/corpus/rules/template_ids.json. A template is a line
 * whose KEY holds a closed slot.
 */
import { sha256Hex } from './sha256.js';

export function templateIdOf(key) {
    return 't' + sha256Hex(key).slice(0, 12);
}
