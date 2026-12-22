const DURATION_LIMITS = Object.freeze({
    day: 365,
    week: 52,
    month: 24
});

function normalizeEstimatedDuration(value, unit) {
    if ((value === null || value === undefined || value === "") && !unit) {
        return null;
    }

    const normalizedUnit = String(unit || "").toLowerCase();
    const normalizedValue = Number(value);
    const maximum = DURATION_LIMITS[normalizedUnit];

    if (
        !Number.isInteger(normalizedValue) ||
        normalizedValue < 1 ||
        !maximum ||
        normalizedValue > maximum
    ) {
        throw new Error("Choose a valid estimated duration.");
    }

    return {
        value: normalizedValue,
        unit: normalizedUnit
    };
}

function calculateEstimatedCompletionDate(startDate, durationValue, durationUnit) {
    const duration = normalizeEstimatedDuration(durationValue, durationUnit);
    const dateText = startDate instanceof Date
        ? startDate.toISOString().slice(0, 10)
        : String(startDate || "").slice(0, 10);
    const match = dateText.match(/^(\d{4})-(\d{2})-(\d{2})$/);

    if (!duration || !match) return null;

    const year = Number(match[1]);
    const monthIndex = Number(match[2]) - 1;
    const day = Number(match[3]);
    const parsedStartDate = new Date(Date.UTC(year, monthIndex, day));
    if (
        parsedStartDate.getUTCFullYear() !== year ||
        parsedStartDate.getUTCMonth() !== monthIndex ||
        parsedStartDate.getUTCDate() !== day
    ) {
        return null;
    }

    let result;

    if (duration.unit === "month") {
        const firstOfTargetMonth = new Date(Date.UTC(year, monthIndex + duration.value, 1));
        const lastDayOfTargetMonth = new Date(Date.UTC(
            firstOfTargetMonth.getUTCFullYear(),
            firstOfTargetMonth.getUTCMonth() + 1,
            0
        )).getUTCDate();

        result = new Date(Date.UTC(
            firstOfTargetMonth.getUTCFullYear(),
            firstOfTargetMonth.getUTCMonth(),
            Math.min(day, lastDayOfTargetMonth)
        ));
    } else {
        result = new Date(Date.UTC(year, monthIndex, day));
        const daysToAdd = duration.unit === "week"
            ? duration.value * 7
            : duration.value;
        result.setUTCDate(result.getUTCDate() + daysToAdd);
    }

    return result.toISOString().slice(0, 10);
}

module.exports = {
    normalizeEstimatedDuration,
    calculateEstimatedCompletionDate
};
