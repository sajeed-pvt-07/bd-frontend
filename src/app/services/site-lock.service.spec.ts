import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { SiteLockService } from './site-lock.service';

describe('SiteLockService', () => {
  let service: SiteLockService;
  let http: HttpTestingController;

  function create(adminDevice = false): void {
    localStorage.removeItem('admin-device');
    if (adminDevice) localStorage.setItem('admin-device', 'true');
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(SiteLockService);
    http = TestBed.inject(HttpTestingController);
  }

  function respond(body: object): Promise<void> {
    const loading = service.load();
    http.expectOne((req) => req.url.endsWith('v1/site-status')).flush(body);
    return loading;
  }

  afterEach(() => localStorage.removeItem('admin-device'));

  it('waits for the server before showing anything', () => {
    create();
    expect(service.ready()).toBeFalse();
    expect(service.showingLock()).toBeFalse();
  });

  it('shows the lock while counting down and uses server time', async () => {
    create();
    const serverTime = Date.now() + 3_600_000; // phone clock an hour behind
    await respond({ state: 'COUNTDOWN', unlockAt: new Date(serverTime + 60_000).toISOString(), serverTime });
    expect(service.showingLock()).toBeTrue();
    expect(Math.abs(service.now() - serverTime)).toBeLessThan(1_000);
  });

  it('shows the site when open', async () => {
    create();
    await respond({ state: 'OPEN', unlockAt: null, serverTime: Date.now() });
    expect(service.ready()).toBeTrue();
    expect(service.showingLock()).toBeFalse();
  });

  it('shows the site when the backend has no lock endpoint yet', async () => {
    create();
    const loading = service.load();
    http.expectOne((req) => req.url.endsWith('v1/site-status')).flush('', { status: 404, statusText: 'Not Found' });
    await loading;
    expect(service.showingLock()).toBeFalse();
    expect(service.ready()).toBeTrue();
  });

  it('lets admin devices through', async () => {
    create(true);
    expect(service.ready()).toBeTrue();
    await respond({ state: 'LOCKED', unlockAt: null, serverTime: Date.now() });
    expect(service.showingLock()).toBeFalse();
  });

  it('a right PIN marks the browser as the admin\'s and opens it', async () => {
    create();
    await respond({ state: 'LOCKED', unlockAt: null, serverTime: Date.now() });
    const result = service.checkPin('2501');
    http.expectOne((req) => req.url.endsWith('site-status/pin')).flush(null, { status: 204, statusText: 'No Content' });
    expect(await result).toBe('ok');
    expect(localStorage.getItem('admin-device')).toBe('true');
    expect(service.showingLock()).toBeFalse();
  });

  it('maps PIN errors', async () => {
    create();
    for (const [status, expected] of [[401, 'wrong'], [429, 'too-many'], [503, 'not-set'], [500, 'error']] as const) {
      const result = service.checkPin('0000');
      http.expectOne((req) => req.url.endsWith('site-status/pin')).flush(null, { status, statusText: 'x' });
      expect(await result).toBe(expected);
    }
    expect(localStorage.getItem('admin-device')).toBeNull();
  });
});
