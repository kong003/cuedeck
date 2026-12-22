#include "cmixer.h"

#include <math.h>
#include <stdlib.h>

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

typedef struct { double b0, b1, b2, a1, a2; } biquad;
typedef struct { double z1, z2; } biquad_state;

struct cm_loudness {
    uint32_t channels;
    uint32_t step;          // frames per 100 ms
    uint32_t filled;        // frames in the current step
    double sum;             // energy of the current step, all channels
    biquad shelf, highpass; // K weighting
    biquad_state (*state)[2];
    double *steps;          // mean square of every finished 100 ms step
    size_t count, capacity;
};

static inline double run(const biquad *f, biquad_state *s, double x) {
    double y = f->b0 * x + s->z1;
    s->z1 = f->b1 * x - f->a1 * y + s->z2;
    s->z2 = f->b2 * x - f->a2 * y;
    return y;
}

cm_loudness *cm_loudness_create(uint32_t channels, double sample_rate) {
    if (channels == 0 || channels > CM_MAX_TRACK_CH || !(sample_rate >= 8000)) return NULL;
    cm_loudness *l = (cm_loudness *)calloc(1, sizeof(*l));
    if (!l) return NULL;
    l->state = calloc(channels, sizeof(*l->state));
    if (!l->state) { free(l); return NULL; }
    l->channels = channels;
    l->step = (uint32_t)(sample_rate / 10.0 + 0.5);

    // BS.1770 gives the coefficients for 48 kHz; these are the analog
    // parameters behind them, so other sample rates work too.
    double k = tan(M_PI * 1681.974450955533 / sample_rate);
    double q = 0.7071752369554196;
    double vh = pow(10.0, 3.999843853973347 / 20.0);
    double vb = pow(vh, 0.4996667741545416);
    double a0 = 1.0 + k / q + k * k;
    l->shelf = (biquad){ (vh + vb * k / q + k * k) / a0, 2.0 * (k * k - vh) / a0,
                         (vh - vb * k / q + k * k) / a0,
                         2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0 };
    k = tan(M_PI * 38.13547087602444 / sample_rate);
    q = 0.5003270373238773;
    a0 = 1.0 + k / q + k * k;
    l->highpass = (biquad){ 1.0, -2.0, 1.0, 2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0 };
    return l;
}

void cm_loudness_destroy(cm_loudness *l) {
    if (!l) return;
    free(l->state);
    free(l->steps);
    free(l);
}

bool cm_loudness_add(cm_loudness *l, const float *samples, uint32_t frames) {
    for (uint32_t i = 0; i < frames; i++) {
        for (uint32_t c = 0; c < l->channels; c++) {
            double x = *samples++;
            if (!isfinite(x)) x = 0;    // one bad sample must not poison the filters
            double y = run(&l->highpass, &l->state[c][1], run(&l->shelf, &l->state[c][0], x));
            l->sum += y * y;
        }
        if (++l->filled < l->step) continue;
        if (l->count == l->capacity) {
            size_t n = l->capacity ? l->capacity * 2 : 1024;
            double *grown = (double *)realloc(l->steps, n * sizeof(double));
            if (!grown) return false;
            l->steps = grown;
            l->capacity = n;
        }
        l->steps[l->count++] = l->sum / l->step;
        l->sum = 0;
        l->filled = 0;
    }
    return true;
}

// Mean energy of the 400 ms blocks (75 % overlap) above `gate`; 0 if none.
static double gated_mean(const cm_loudness *l, double gate) {
    double sum = 0;
    size_t n = 0;
    for (size_t i = 3; i < l->count; i++) {
        double e = (l->steps[i - 3] + l->steps[i - 2] + l->steps[i - 1] + l->steps[i]) / 4.0;
        if (e > gate) { sum += e; n++; }
    }
    return n ? sum / (double)n : 0;
}

double cm_loudness_integrated(const cm_loudness *l) {
    const double absolute = pow(10.0, (-70.0 + 0.691) / 10.0);
    double mean = gated_mean(l, absolute);
    if (mean <= 0) return CM_LOUDNESS_SILENT;
    double relative = mean / 10.0;      // -10 LU
    mean = gated_mean(l, relative > absolute ? relative : absolute);
    return mean > 0 ? -0.691 + 10.0 * log10(mean) : CM_LOUDNESS_SILENT;
}
