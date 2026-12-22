/**
 * Letters falling like snow behind the page, while an announcement with the Christmas decor is on.
 *
 * Every flake is a letter from the name of one of the site's languages, written by that language
 * (`data-decor-names`): the site exists to translate games, so what falls is writing. Each language
 * is drawn first and a letter of its name second, so twelve Latin alphabets do not bury the others.
 *
 * It has a plain 2D canvas of its own rather than a figure in the WebGL field: a figure comes and
 * goes in the rotation, this stays for the whole period, and a machine with no WebGL gets it too.
 *
 * What it obeys is ambient/motion.js, like everything else that moves: the background setting slows
 * it or stops it, and a system set to reduced motion gets no snow unless the visitor has chosen a
 * background speed themself.
 */

import { backgroundSpeed, isChosen, onMotionChange, systemAsksReduced } from './motion.js';

/** The site's own purples, and gold for one flake in eight. */
const PURPLES = ['#c4b5fd', '#a78bfa', '#d8b4fe', '#818cf8'];
const GOLD = '#fbbf24';
const GOLD_SHARE = 1 / 8;

/** One flake for this many square pixels of window: a wide screen gets more, not a denser fall. */
const AREA_PER_FLAKE = 26000;

/** Far flakes are small, slow and faint; near ones the opposite. Sizes in px, speeds in px/s. */
const SIZE = [11, 26];
const FALL = [14, 42];
const ALPHA = [0.26, 0.6];

const mix = ([from, to], k) => from + (to - from) * k;
const oneOf = (list) => list[(Math.random() * list.length) | 0];

/** The letters of each name, as a reader counts them: a vowel sign stays with its consonant. */
function alphabets(names) {
    const split = window.Intl?.Segmenter
        ? (name) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(name)].map((s) => s.segment)
        : (name) => [...name.normalize('NFC')];

    return names.map((name) => {
        const letters = split(name).filter((c) => /\p{L}/u.test(c));
        // What only that language writes, when its name holds some: ç rather than a, ñ rather than o
        const own = letters.filter((c) => c.codePointAt(0) > 127);
        return own.length ? own : letters;
    }).filter((letters) => letters.length);
}

export function startSnow() {
    const { decor, decorNames } = document.body.dataset;
    if (decor !== 'christmas') return;

    const languages = alphabets((decorNames || '').split('|'));
    if (!languages.length) return;

    const canvas = document.createElement('canvas');
    canvas.className = 'snow-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.prepend(canvas);
    // Over the moving field, which put itself first a moment ago
    const field = document.querySelector('.ambient-canvas');
    if (field) field.after(canvas);
    const ctx = canvas.getContext('2d');

    let width = 0;
    let height = 0;
    let scale = 1;
    let flakes = [];
    let running = false;
    let last = 0;

    const speed = () => (systemAsksReduced() && !isChosen('background') ? 0 : backgroundSpeed());

    /** A flake is a small picture drawn once: writing text on every frame is what costs. */
    function stamp(letter, colour, size) {
        const picture = document.createElement('canvas');
        const side = Math.ceil(size * 2 * scale);
        picture.width = picture.height = side;
        const pen = picture.getContext('2d');
        pen.font = `600 ${size * scale}px system-ui, sans-serif`;
        pen.textAlign = 'center';
        pen.textBaseline = 'middle';
        pen.fillStyle = colour;
        pen.fillText(letter, side / 2, side / 2);
        return picture;
    }

    function dress(flake) {
        const near = Math.random();
        const size = mix(SIZE, near);
        const golden = Math.random() < GOLD_SHARE;
        return Object.assign(flake, {
            size,
            picture: stamp(oneOf(oneOf(languages)), golden ? GOLD : oneOf(PURPLES), size),
            alpha: mix(ALPHA, near),
            fall: mix(FALL, near),
            x: Math.random() * width,
            sway: 8 + Math.random() * 22,
            phase: Math.random() * Math.PI * 2,
            rate: 0.3 + Math.random() * 0.5,
            tilt: (Math.random() - 0.5) * 0.9,
        });
    }

    function fit() {
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const sharper = ratio !== scale;
        scale = ratio;
        width = window.innerWidth;
        height = window.innerHeight;
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);

        const wanted = Math.round((width * height) / AREA_PER_FLAKE);
        if (sharper) flakes = [];
        flakes.length = Math.min(flakes.length, wanted);
        while (flakes.length < wanted) flakes.push(dress({ y: Math.random() * height }));
    }

    function frame(now) {
        const pace = speed();
        if (pace === 0) {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            running = false;
            return;
        }
        // A tab left in the background comes back with one very long frame
        const dt = Math.min((now - last) / 1000, 0.1) * pace;
        last = now;

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        for (const flake of flakes) {
            flake.y += flake.fall * dt;
            flake.phase += flake.rate * dt;
            if (flake.y > height + flake.size) dress(flake).y = -flake.size;
            if (flake.x > width) flake.x = Math.random() * width;

            const swing = Math.sin(flake.phase);
            const angle = flake.tilt + swing * 0.25;
            const cos = Math.cos(angle) * scale;
            const sin = Math.sin(angle) * scale;
            ctx.setTransform(cos, sin, -sin, cos, (flake.x + swing * flake.sway) * scale, flake.y * scale);
            ctx.globalAlpha = flake.alpha;
            ctx.drawImage(flake.picture, -flake.size, -flake.size, flake.size * 2, flake.size * 2);
        }
        requestAnimationFrame(frame);
    }

    function wake() {
        if (running || speed() === 0) return;
        running = true;
        last = performance.now();
        requestAnimationFrame(frame);
    }

    fit();
    wake();
    window.addEventListener('resize', fit, { passive: true });
    onMotionChange(wake);
}
