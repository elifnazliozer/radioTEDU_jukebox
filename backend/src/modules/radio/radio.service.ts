import type { Clock } from '../../core/ports/clock.port.js';
import type { RadioRepository } from './ports/radio.repository.js';

const recentHistoryWindowMs = 15 * 60 * 1000;

export class RadioService {
  constructor(
    private readonly repository: RadioRepository,
    private readonly streamUrl: string,
    private readonly clock: Clock,
  ) {}

  getStatus() {
    return {
      is_live: true,
      stream_url: this.streamUrl,
      current_show: 'Non-stop Müzik',
      listeners_count: 0,
    };
  }

  getSchedule() {
    return this.repository.listActiveSchedule();
  }

  getHistory(channelId: string) {
    return this.repository.listRecentHistory(channelId, new Date(this.clock.now().getTime() - recentHistoryWindowMs));
  }
}
