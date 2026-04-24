import crypto from 'crypto';

export interface ClaimsSwitchConfig {
  apiKey: string;
  baseUrl?: string;
  isSandbox?: boolean;
}

export class ClaimsSwitchClient {
  private apiKey: string;
  private baseUrl: string;
  private isSandbox: boolean;

  constructor(config: ClaimsSwitchConfig) {
    this.apiKey = config.apiKey;
    this.baseUrl = config.baseUrl || 'http://localhost:4000/api/v1';
    this.isSandbox = config.isSandbox || false;
  }

  private async request(endpoint: string, method: string = 'GET', body?: any) {
    const headers: Record<string, string> = {
      'x-api-key': this.apiKey,
    };
    if (body) {
      headers['Content-Type'] = 'application/json';
    }

    const response = await fetch(`${this.baseUrl}${endpoint}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });

    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(`ClaimsSwitch API Error ${response.status}: ${data?.message || response.statusText}`);
    }
    return data;
  }

  public eligibility = {
    check: async (memberNo: string, hospitalId: string) => {
      return this.request(`/eligibility/check?memberNo=${memberNo}&hospitalId=${hospitalId}`);
    }
  };

  public claims = {
    submit: async (payload: {
      memberNo: string;
      visitDate: string;
      visitType: string;
      diagnosis: string;
      icdCode?: string;
      items: Array<{ description: string; category: string; quantity: number; unitPrice: number }>;
    }) => {
      return this.request('/claims/submit', 'POST', { ...payload, isSandbox: this.isSandbox });
    },
    status: async (claimNo: string) => {
      return this.request(`/claims/${claimNo}/status`);
    },
    cancel: async (claimNo: string) => {
      return this.request(`/claims/${claimNo}/cancel`, 'POST');
    }
  };

  public webhooks = {
    /**
     * Helper to verify the HMAC SHA-256 signature of incoming webhooks.
     */
    verifySignature: (rawPayload: string, signatureHeader: string, secret: string): boolean => {
      const expectedSignature = crypto
        .createHmac('sha256', secret)
        .update(rawPayload)
        .digest('hex');
      
      return crypto.timingSafeEqual(Buffer.from(signatureHeader), Buffer.from(expectedSignature));
    }
  };
}
