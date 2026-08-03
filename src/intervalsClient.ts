export interface IntervalsConfig {
  apiKey: string;
  athleteId?: string;
}

export interface ActivitySummary {
  id: string;
  name: string;
  type: string;
  start_date_local: string;
  distance: number; // in meters
  moving_time: number; // in seconds
  elapsed_time: number; // in seconds
  total_elevation_gain: number;
  average_speed: number; // m/s
  max_speed: number; // m/s
  average_heartrate?: number;
  max_heartrate?: number;
  average_cadence?: number; // rpm/spm
  icu_training_load?: number;
  icu_intensity?: number;
  pace_formatted?: string; // min/km
  description?: string;
}

export interface ActivityDetail extends ActivitySummary {
  icu_weighted_avg_watts?: number;
  icu_average_watts?: number;
  calories?: number;
  device_name?: string;
  gap?: number; // Gradient Adjusted Pace (m/s)
  icu_zone_times?: Array<{ id: string; secs: number }>;
  icu_intervals?: Array<{
    id: number;
    type: string;
    label?: string;
    start_index: number;
    end_index: number;
    elapsed_time: number;
    moving_time: number;
    distance: number;
    average_speed: number;
    average_heartrate?: number;
    max_heartrate?: number;
    average_cadence?: number;
  }>;
}

export interface WellnessRecord {
  id: string;
  ctl?: number; // Fitness
  atl?: number; // Fatigue
  ctlLoad?: number;
  atlLoad?: number;
  sportInfo?: Array<{
    type: string;
    ctl: number;
    atl: number;
  }>;
  restingHR?: number;
  hrv?: number;
  weight?: number;
  sleepSecs?: number;
  sleepScore?: number;
  soreness?: number;
  fatigue?: number;
  stress?: number;
  comments?: string;
}

export class IntervalsClient {
  private apiKey: string;
  private athleteId: string;
  private baseUrl = 'https://intervals.icu/api/v1';

  constructor(config: IntervalsConfig) {
    if (!config.apiKey) {
      throw new Error('INTERVALS_API_KEY is required');
    }
    this.apiKey = config.apiKey;
    this.athleteId = config.athleteId || 'current';
  }

  private getAuthHeader(): string {
    const authString = `API_KEY:${this.apiKey}`;
    const base64Auth = Buffer.from(authString).toString('base64');
    return `Basic ${base64Auth}`;
  }

  private async fetchApi<T>(endpoint: string): Promise<T> {
    const url = `${this.baseUrl}${endpoint}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Authorization': this.getAuthHeader(),
        'Accept': 'application/json',
        'User-Agent': 'Intervals-MCP-Running-Analysis/1.0',
      },
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Intervals API Error (${response.status}): ${errorText || response.statusText}`);
    }

    return response.json() as Promise<T>;
  }

  // Format pace from speed in m/s to min/km string (e.g. 5:15 /km)
  public static formatPace(speedMps?: number): string {
    if (!speedMps || speedMps <= 0) return 'N/A';
    const totalSeconds = Math.round(1000 / speedMps);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${seconds < 10 ? '0' : ''}${seconds} /km`;
  }

  // Format seconds into HH:MM:SS or MM:SS
  public static formatDuration(seconds?: number): string {
    if (!seconds) return '00:00';
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    if (hrs > 0) {
      return `${hrs}:${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
    }
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  }

  async getAthlete(): Promise<any> {
    return this.fetchApi<any>(`/athlete/${this.athleteId}`);
  }

  async listActivities(oldest?: string, newest?: string): Promise<ActivitySummary[]> {
    const params = new URLSearchParams();
    const effectiveOldest = oldest || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    params.append('oldest', effectiveOldest);
    if (newest) params.append('newest', newest);

    const queryString = `?${params.toString()}`;
    const rawActivities = await this.fetchApi<any[]>(`/athlete/${this.athleteId}/activities${queryString}`);
    
    return rawActivities.map(act => ({
      id: act.id,
      name: act.name,
      type: act.type,
      start_date_local: act.start_date_local,
      distance: act.distance,
      moving_time: act.moving_time,
      elapsed_time: act.elapsed_time,
      total_elevation_gain: act.total_elevation_gain,
      average_speed: act.average_speed,
      max_speed: act.max_speed,
      average_heartrate: act.average_heartrate,
      max_heartrate: act.max_heartrate,
      average_cadence: act.average_cadence ? act.average_cadence * (act.type === 'Run' ? 2 : 1) : undefined, // Convert single leg SPM to SPM if needed
      icu_training_load: act.icu_training_load,
      icu_intensity: act.icu_intensity,
      pace_formatted: IntervalsClient.formatPace(act.average_speed),
      description: act.description,
    }));
  }

  async getStreams(activityId: string): Promise<any[]> {
    return this.fetchApi<any[]>(`/activity/${activityId}/streams`);
  }

  async getActivityDetail(activityId: string): Promise<ActivityDetail> {
    const act = await this.fetchApi<any>(`/activity/${activityId}`);

    let intervals = act.icu_intervals?.map((inv: any) => ({
      id: inv.id,
      type: inv.type,
      label: inv.label,
      start_index: inv.start_index,
      end_index: inv.end_index,
      elapsed_time: inv.elapsed_time,
      moving_time: inv.moving_time,
      distance: inv.distance,
      average_speed: inv.average_speed,
      average_heartrate: inv.average_heartrate,
      max_heartrate: inv.max_heartrate,
      average_cadence: inv.average_cadence ? inv.average_cadence * (act.type === 'Run' ? 2 : 1) : undefined,
    }));

    // ponytail: fallback to 1km splits from streams if icu_intervals is empty
    if (!intervals || intervals.length === 0) {
      try {
        const streams = await this.getStreams(activityId);
        const distStream = streams.find((s: any) => s.type === 'distance')?.data || [];
        const timeStream = streams.find((s: any) => s.type === 'time')?.data || [];
        const hrStream = streams.find((s: any) => s.type === 'heartrate')?.data || [];
        const cadenceStream = streams.find((s: any) => s.type === 'cadence')?.data || [];

        if (distStream.length > 0) {
          intervals = [];
          let currentKm = 1;
          let lastIndex = 0;
          let lastDistance = 0;
          let lastTime = 0;

          for (let i = 0; i < distStream.length; i++) {
            const dist = distStream[i];
            const time = timeStream[i];

            if (dist >= currentKm * 1000 || i === distStream.length - 1) {
              const splitDist = dist - lastDistance;
              const splitTime = time - lastTime;
              const speedMps = splitTime > 0 ? splitDist / splitTime : 0;

              const hrSegment = hrStream.slice(lastIndex, i + 1).filter((h: number) => h > 0);
              const avgHr = hrSegment.length > 0 ? Math.round(hrSegment.reduce((a: number, b: number) => a + b, 0) / hrSegment.length) : undefined;

              const cadSegment = cadenceStream.slice(lastIndex, i + 1).filter((c: number) => c > 0);
              const avgCad = cadSegment.length > 0 ? Math.round((cadSegment.reduce((a: number, b: number) => a + b, 0) / cadSegment.length) * (act.type === 'Run' ? 2 : 1)) : undefined;

              intervals.push({
                id: currentKm,
                type: 'SPLIT',
                label: `Split ${currentKm}`,
                start_index: lastIndex,
                end_index: i,
                elapsed_time: splitTime,
                moving_time: splitTime,
                distance: splitDist,
                average_speed: speedMps,
                average_heartrate: avgHr,
                average_cadence: avgCad,
              });

              lastIndex = i;
              lastDistance = dist;
              lastTime = time;
              currentKm++;
            }
          }
        }
      } catch (streamErr) {
        // Ignore stream fallback failure if streams API unavailable
      }
    }

    return {
      id: act.id,
      name: act.name,
      type: act.type,
      start_date_local: act.start_date_local,
      distance: act.distance,
      moving_time: act.moving_time,
      elapsed_time: act.elapsed_time,
      total_elevation_gain: act.total_elevation_gain,
      average_speed: act.average_speed,
      max_speed: act.max_speed,
      average_heartrate: act.average_heartrate,
      max_heartrate: act.max_heartrate,
      average_cadence: act.average_cadence ? act.average_cadence * (act.type === 'Run' ? 2 : 1) : undefined,
      icu_training_load: act.icu_training_load,
      icu_intensity: act.icu_intensity,
      pace_formatted: IntervalsClient.formatPace(act.average_speed),
      description: act.description,
      icu_weighted_avg_watts: act.icu_weighted_avg_watts,
      icu_average_watts: act.icu_average_watts,
      calories: act.calories,
      device_name: act.device_name,
      gap: act.gap,
      icu_zone_times: act.icu_zone_times,
      icu_intervals: intervals,
    };
  }

  async getWellness(oldest?: string, newest?: string): Promise<WellnessRecord[]> {
    const params = new URLSearchParams();
    if (oldest) params.append('oldest', oldest);
    if (newest) params.append('newest', newest);

    const queryString = params.toString() ? `?${params.toString()}` : '';
    return this.fetchApi<WellnessRecord[]>(`/athlete/${this.athleteId}/wellness${queryString}`);
  }
}
