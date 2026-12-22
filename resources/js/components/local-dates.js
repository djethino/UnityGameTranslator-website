/**
 * Dates in the time zone of whoever is looking, on a server that keeps them in UTC.
 *
 *   <input type="datetime-local" data-local-date="starts_at"> beside <input type="hidden" name="starts_at">
 *   <time datetime="2026-12-23T23:00:00Z" data-local-time>…</time>
 *
 * A `datetime-local` value carries no zone at all, so it is never the one that is sent: the hidden
 * field is, with an instant that means the same thing everywhere.
 */

const pad = (n) => String(n).padStart(2, '0');

const toField = (date) =>
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

export function startLocalDates() {
    document.querySelectorAll('[data-local-date]').forEach((field) => {
        const sent = field.form.elements.namedItem(field.dataset.localDate);
        if (sent.value) field.value = toField(new Date(sent.value));
        field.addEventListener('input', () => {
            sent.value = field.value ? new Date(field.value).toISOString() : '';
        });
    });

    const format = new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
        dateStyle: 'medium', timeStyle: 'short',
    });
    document.querySelectorAll('time[data-local-time]').forEach((el) => {
        el.textContent = format.format(new Date(el.dateTime));
    });

    document.querySelectorAll('[data-local-zone]').forEach((el) => {
        el.textContent = Intl.DateTimeFormat().resolvedOptions().timeZone;
    });
}
