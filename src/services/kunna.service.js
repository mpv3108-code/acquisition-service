function getTimeRange() {
    const now = new Date();
    const target = new Date(Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate(),
        0, 0, 0, 0
    ));

    // Si son más de las 23h, predecimos mañana; si no, predecimos hoy
    if (now.getHours() >= 23) {
        target.setUTCDate(target.getUTCDate() + 1);
    }

    const predictionDate = new Date(target);
    const end = new Date(predictionDate);
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - 3);

    return {
        start,
        end,
        predictionDate
    };
}

async function fetchKunna(timeStart, timeEnd) {
    const url = process.env.KUNNA_URL;
    const token = process.env.TOKEN;
    const alias = process.env.KUNNA_ALIAS;

    const headers = {
        'Content-Type': 'application/json',
        'x-token-open-api': token
    };

    const body = {
        time_range: {
            start: timeStart.toISOString(),
            end: timeEnd.toISOString()
        },
        aggregation: {
            operations: 'sum',
            interval_minutes: 1440,
            group_by: 'device_id'
        },
        filters: [
            { field: 'magnitude', values: ['electricityfacility'] },
            { field: 'device_id', values: [alias] }
        ],
        export_format: 'json'
    };

    const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body)
    });

    if (!response.ok) {
        throw new Error(`KUNNA_BAD_STATUS:${response.status}`);
    }

    return response.json();
}

function processMeasurements(data) {
    // Extraer los registros de la respuesta
    const records = data?.data?.records;

    if (!Array.isArray(records)) {
        throw new Error('KUNNA_INVALID_RESULT');
    }

    // Transformar los registros
    const measurements = records
        .map(record => ({
            timestamp: new Date(record.timestamp),
            consumption: Number(record.value)
        }))
        .filter(m =>
            !Number.isNaN(m.timestamp.getTime()) &&
            Number.isFinite(m.consumption)
        );

    // Ordenar cronológicamente del más reciente al más antiguo
    measurements.sort((a, b) => b.timestamp - a.timestamp);

    // Validar que tenemos los tres días necesarios
    if (measurements.length < 3) {
        throw new Error(`KUNNA_INSUFFICIENT_DATA: expected 3 measurements, got ${measurements.length}`);
    }

    // Devolver las tres medidas más recientes
    return measurements.slice(0, 3);
}

function buildFeatures(measurements, predictionDate) {
    const consumo_t = measurements[0].consumption;
    const consumo_t_1 = measurements[1].consumption;
    const consumo_t_2 = measurements[2].consumption;

    const hora = predictionDate.getUTCHours();
    // En JS Domingo=0..Sábado=6; en Python/Pandas Lunes=0..Domingo=6
    const dia_semana = (predictionDate.getUTCDay() + 6) % 7;
    // En JS mes es 0..11; en Python/Pandas es 1..12
    const mes = predictionDate.getUTCMonth() + 1;
    const dia_mes = predictionDate.getUTCDate();

    return [
        consumo_t,
        consumo_t_1,
        consumo_t_2,
        hora,
        dia_semana,
        mes,
        dia_mes
    ];
}

async function acquireSample() {
    // 1: Calcular rango temporal y obtener los datos desde KUNNA
    const timeRange = getTimeRange();
    const data = await fetchKunna(timeRange.start, timeRange.end);

    // 2: Procesar los datos recibidos
    const measurements = processMeasurements(data);

    // 3: Construir el vector de siete features
    const features = buildFeatures(measurements, timeRange.predictionDate);

    // 4: Devolver la muestra completa lista para persistencia
    return {
        source: 'KUNNA',
        deviceId: process.env.KUNNA_ALIAS,
        magnitude: 'electricityfacility',
        metric: 'kWh',
        timeStart: timeRange.start,
        timeEnd: timeRange.end,
        predictionDate: timeRange.predictionDate,
        measurements,
        features,
        featureCount: features.length
    };
}

module.exports = {
    acquireSample,
    getTimeRange,
    processMeasurements,
    buildFeatures
};
