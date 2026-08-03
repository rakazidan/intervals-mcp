import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { IntervalsClient } from './intervalsClient.js';

const API_KEY = process.env.INTERVALS_API_KEY || '';
const ATHLETE_ID = process.env.INTERVALS_ATHLETE_ID || 'current';

function getClient(): IntervalsClient {
  if (!API_KEY) {
    throw new Error(
      'INTERVALS_API_KEY environment variable is not set. Please configure it in your Claude Desktop configuration.'
    );
  }
  return new IntervalsClient({ apiKey: API_KEY, athleteId: ATHLETE_ID });
}

const server = new Server(
  {
    name: 'intervals-running-mcp',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'get_athlete_profile',
        description:
          'Mengambil profil atlet dari Intervals.icu termasuk zona Heart Rate (HR), zona Pace, dan ambang batas (threshold) lari.',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'list_running_activities',
        description:
          'Mengambil daftar aktivitas lari terbaru dari Intervals.icu (jarak, pace, heart rate, cadence, training load).',
        inputSchema: {
          type: 'object',
          properties: {
            days_back: {
              type: 'number',
              description: 'Jumlah hari ke belakang untuk mengambil data aktivitas (default: 30)',
              default: 30,
            },
            limit: {
              type: 'number',
              description: 'Batas maksimal jumlah aktivitas yang dikembalikan (default: 15)',
              default: 15,
            },
            activity_type: {
              type: 'string',
              description: 'Tipe aktivitas (default: "Run", bisa "TrailRun", "VirtualRun", atau "All")',
              default: 'Run',
            },
          },
        },
      },
      {
        name: 'get_activity_detail',
        description:
          'Mengambil detail lengkap 1 sesi lari dari Intervals.icu (split/interval per km, GAP pace, HR zones, cadence, elevation, dan intensity).',
        inputSchema: {
          type: 'object',
          properties: {
            activity_id: {
              type: 'string',
              description: 'ID unik aktivitas di Intervals.icu (misal: "i1234567" atau "8912345")',
            },
          },
          required: ['activity_id'],
        },
      },
      {
        name: 'get_running_fitness_wellness',
        description:
          'Mengambil data kebugaran & wellness atlet dari Intervals.icu (Fitness/CTL, Fatigue/ATL, Form/TSB, Resting HR, HRV, Sleep).',
        inputSchema: {
          type: 'object',
          properties: {
            days_back: {
              type: 'number',
              description: 'Jumlah hari ke belakang untuk data fitness/wellness (default: 30)',
              default: 30,
            },
          },
        },
      },
      {
        name: 'get_running_summary',
        description:
          'Menghitung statistik & rekapitulasi performa lari (total km, durasi, rata-rata pace, variasi HR, total beban/training load, dan breakdown mingguan).',
        inputSchema: {
          type: 'object',
          properties: {
            days_back: {
              type: 'number',
              description: 'Rentang waktu analisis dalam hari (default: 30 hari terakhir)',
              default: 30,
            },
          },
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    const client = getClient();

    if (name === 'get_athlete_profile') {
      const profile = await client.getAthlete();
      const runSettings = profile.icu_settings?.sportSettings?.find((s: any) => s.types?.includes('Run')) || {};
      
      const result = {
        name: profile.name || profile.username,
        id: profile.id,
        sex: profile.sex,
        weight: profile.weight,
        bio: profile.bio,
        running_settings: {
          threshold_hr: runSettings.threshold_hr || profile.icu_settings?.threshold_hr,
          max_hr: profile.icu_settings?.max_hr,
          lthr: runSettings.threshold_hr,
          threshold_pace_m_s: runSettings.threshold_pace,
          threshold_pace_formatted: IntervalsClient.formatPace(runSettings.threshold_pace),
          hr_zones: runSettings.hr_zones || profile.icu_settings?.hr_zones,
          pace_zones: runSettings.pace_zones,
        },
      };

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    }

    if (name === 'list_running_activities') {
      const daysBack = (args?.days_back as number) || 30;
      const limit = (args?.limit as number) || 15;
      const activityType = (args?.activity_type as string) || 'Run';

      const oldestDate = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      const newestDate = new Date().toISOString().split('T')[0];

      let activities = await client.listActivities(oldestDate, newestDate);

      if (activityType !== 'All') {
        activities = activities.filter((a) =>
          activityType === 'Run'
            ? ['Run', 'TrailRun', 'VirtualRun'].includes(a.type)
            : a.type === activityType
        );
      }

      activities = activities.slice(0, limit);

      const formatted = activities.map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        date: a.start_date_local,
        distance_km: Number((a.distance / 1000).toFixed(2)),
        duration: IntervalsClient.formatDuration(a.moving_time),
        pace: a.pace_formatted,
        avg_hr: a.average_heartrate,
        max_hr: a.max_heartrate,
        cadence_spm: a.average_cadence,
        elevation_gain_m: a.total_elevation_gain,
        training_load: a.icu_training_load,
        intensity_percent: a.icu_intensity,
      }));

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(formatted, null, 2),
          },
        ],
      };
    }

    if (name === 'get_activity_detail') {
      const activityId = args?.activity_id as string;
      if (!activityId) {
        throw new Error('activity_id parameter is required');
      }

      const detail = await client.getActivityDetail(activityId);

      const formattedSplits = detail.icu_intervals?.map((inv, idx) => ({
        split_number: idx + 1,
        label: inv.label || `Split ${idx + 1}`,
        distance_m: inv.distance,
        distance_km: Number((inv.distance / 1000).toFixed(2)),
        duration: IntervalsClient.formatDuration(inv.moving_time),
        pace: IntervalsClient.formatPace(inv.average_speed),
        avg_hr: inv.average_heartrate,
        max_hr: inv.max_heartrate,
        avg_cadence_spm: inv.average_cadence,
      }));

      const result = {
        id: detail.id,
        name: detail.name,
        type: detail.type,
        date: detail.start_date_local,
        device: detail.device_name,
        summary: {
          distance_km: Number((detail.distance / 1000).toFixed(2)),
          duration: IntervalsClient.formatDuration(detail.moving_time),
          pace: detail.pace_formatted,
          gap_pace: IntervalsClient.formatPace(detail.gap),
          avg_hr: detail.average_heartrate,
          max_hr: detail.max_heartrate,
          avg_cadence_spm: detail.average_cadence,
          elevation_gain_m: detail.total_elevation_gain,
          training_load: detail.icu_training_load,
          intensity_percent: detail.icu_intensity,
          weighted_avg_watts: detail.icu_weighted_avg_watts,
          calories: detail.calories,
        },
        description: detail.description,
        intervals_splits: formattedSplits || [],
      };

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    }

    if (name === 'get_running_fitness_wellness') {
      const daysBack = (args?.days_back as number) || 30;
      const oldestDate = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      const newestDate = new Date().toISOString().split('T')[0];

      const records = await client.getWellness(oldestDate, newestDate);

      const formatted = records.map((r) => {
        const ctl = r.ctl ?? 0;
        const atl = r.atl ?? 0;
        const formTSB = ctl - atl;
        return {
          date: r.id,
          fitness_ctl: ctl,
          fatigue_atl: atl,
          form_tsb: Number(formTSB.toFixed(1)),
          resting_hr: r.restingHR,
          hrv: r.hrv,
          sleep_hours: r.sleepSecs ? Number((r.sleepSecs / 3600).toFixed(1)) : undefined,
          sleep_score: r.sleepScore,
          soreness: r.soreness,
          fatigue_rating: r.fatigue,
          stress_rating: r.stress,
        };
      });

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(formatted, null, 2),
          },
        ],
      };
    }

    if (name === 'get_running_summary') {
      const daysBack = (args?.days_back as number) || 30;
      const oldestDate = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      const newestDate = new Date().toISOString().split('T')[0];

      const activities = await client.listActivities(oldestDate, newestDate);
      const runActivities = activities.filter((a) =>
        ['Run', 'TrailRun', 'VirtualRun'].includes(a.type)
      );

      const totalRuns = runActivities.length;
      const totalDistanceMeters = runActivities.reduce((acc, a) => acc + (a.distance || 0), 0);
      const totalDurationSecs = runActivities.reduce((acc, a) => acc + (a.moving_time || 0), 0);
      const totalLoad = runActivities.reduce((acc, a) => acc + (a.icu_training_load || 0), 0);
      const totalElevation = runActivities.reduce((acc, a) => acc + (a.total_elevation_gain || 0), 0);

      const avgSpeedMps = totalDurationSecs > 0 ? totalDistanceMeters / totalDurationSecs : 0;
      const avgPace = IntervalsClient.formatPace(avgSpeedMps);

      const hrSum = runActivities.reduce((acc, a) => acc + (a.average_heartrate || 0), 0);
      const hrCount = runActivities.filter((a) => a.average_heartrate).length;
      const overallAvgHr = hrCount > 0 ? Math.round(hrSum / hrCount) : null;

      // Group by calendar week (ISO week string or Sunday/Monday start)
      const weeklyMap: Record<string, { runs: number; distance_m: number; duration_s: number; load: number }> = {};
      runActivities.forEach((a) => {
        const d = new Date(a.start_date_local);
        const dayOfWeek = d.getDay();
        const startOfWeek = new Date(d);
        startOfWeek.setDate(d.getDate() - (dayOfWeek === 0 ? 6 : dayOfWeek - 1));
        const weekKey = startOfWeek.toISOString().split('T')[0];

        if (!weeklyMap[weekKey]) {
          weeklyMap[weekKey] = { runs: 0, distance_m: 0, duration_s: 0, load: 0 };
        }
        weeklyMap[weekKey].runs += 1;
        weeklyMap[weekKey].distance_m += a.distance || 0;
        weeklyMap[weekKey].duration_s += a.moving_time || 0;
        weeklyMap[weekKey].load += a.icu_training_load || 0;
      });

      const weeklyBreakdown = Object.entries(weeklyMap)
        .sort((a, b) => b[0].localeCompare(a[0]))
        .map(([weekStart, data]) => ({
          week_start_date: weekStart,
          runs_count: data.runs,
          total_distance_km: Number((data.distance_m / 1000).toFixed(2)),
          total_duration: IntervalsClient.formatDuration(data.duration_s),
          avg_pace: IntervalsClient.formatPace(data.duration_s > 0 ? data.distance_m / data.duration_s : 0),
          total_load: Number(data.load.toFixed(1)),
        }));

      const result = {
        period_days: daysBack,
        start_date: oldestDate,
        end_date: newestDate,
        summary: {
          total_runs: totalRuns,
          total_distance_km: Number((totalDistanceMeters / 1000).toFixed(2)),
          total_duration: IntervalsClient.formatDuration(totalDurationSecs),
          total_duration_hours: Number((totalDurationSecs / 3600).toFixed(1)),
          average_pace: avgPace,
          average_heartrate: overallAvgHr,
          total_training_load: Number(totalLoad.toFixed(1)),
          total_elevation_gain_m: Number(totalElevation.toFixed(0)),
          avg_run_distance_km: totalRuns > 0 ? Number((totalDistanceMeters / 1000 / totalRuns).toFixed(2)) : 0,
        },
        weekly_breakdown: weeklyBreakdown,
      };

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (error: any) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: `Error executing ${name}: ${error.message || String(error)}`,
        },
      ],
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('Intervals Running MCP Server running on stdio');
}

main().catch((err) => {
  console.error('Fatal server error:', err);
  process.exit(1);
});
