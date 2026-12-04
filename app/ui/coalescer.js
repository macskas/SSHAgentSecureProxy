const createCoalescer = function ({ quietMs, maxMs, run }) {
    let timer = null;
    let firstPoke = null;

    const fire = function () {
        if (timer) {
            clearTimeout(timer);
        }
        timer = null;
        firstPoke = null;
        run();
    }

    const poke = function () {
        const now = Date.now();
        if (firstPoke === null) {
            firstPoke = now;
        }
        if (timer) {
            clearTimeout(timer);
        }
        const wait = Math.max(0, Math.min(quietMs, maxMs - (now - firstPoke)));
        timer = setTimeout(fire, wait);
    }

    return { poke, flush: fire };
}

module.exports = { createCoalescer };
