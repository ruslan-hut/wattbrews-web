import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { of, Subject } from 'rxjs';
import { ChargeInitiationComponent } from './charge-initiation.component';
import { ChargePointService } from '../../../core/services/chargepoint.service';
import { UserInfoService } from '../../../core/services/user-info.service';
import { AuthService } from '../../../core/services/auth.service';
import { NotificationService } from '../../../core/services/notification.service';
import { SimpleTranslationService } from '../../../core/services/simple-translation.service';
import { StationDetail } from '../../../core/models/station-detail.model';
import { UserPaymentMethod } from '../../../core/models/user-info.model';

type Connector = StationDetail['connectors'][0];

describe('ChargeInitiationComponent start rules', () => {
  let component: ChargeInitiationComponent;
  let dialog: jasmine.SpyObj<MatDialog>;
  let notifications: jasmine.SpyObj<NotificationService>;

  const connector = (status: string, connector_id = 1) => ({ connector_id, status }) as Connector;
  let stationDetail$: Subject<StationDetail>;
  const card = (fail_count: number) =>
    ({ identifier: 'card-1234', fail_count, is_default: true }) as UserPaymentMethod;

  const select = (c: Connector | null, m: UserPaymentMethod | null) => {
    const internals = component as unknown as {
      _selectedConnector: { set(v: Connector | null): void };
      _selectedPaymentMethod: { set(v: UserPaymentMethod | null): void };
      _stationDetail: { set(v: StationDetail): void };
    };
    internals._selectedConnector.set(c);
    internals._selectedPaymentMethod.set(m);
    internals._stationDetail.set({
      charge_point_id: 'CP1',
      title: 'Station',
      connectors: [],
    } as unknown as StationDetail);
  };

  beforeEach(() => {
    stationDetail$ = new Subject<StationDetail>();
    dialog = jasmine.createSpyObj<MatDialog>('MatDialog', ['open']);
    dialog.open.and.returnValue({ afterClosed: () => of(undefined) } as never);
    notifications = jasmine.createSpyObj<NotificationService>('NotificationService', [
      'warning',
      'error',
    ]);

    TestBed.configureTestingModule({
      providers: [
        {
          provide: ChargePointService,
          useValue: {
            loading: signal(false),
            error: signal(null),
            getStationDetail: () => stationDetail$,
          },
        },
        { provide: UserInfoService, useValue: { getPaymentMethods: () => [] } },
        { provide: AuthService, useValue: { user$: of(null) } },
        { provide: NotificationService, useValue: notifications },
        {
          provide: SimpleTranslationService,
          useValue: { get: (k: string) => k, getReactive: (k: string) => k },
        },
        { provide: ActivatedRoute, useValue: { params: of({}), snapshot: { params: {} } } },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
        { provide: Location, useValue: { back: () => undefined } },
        { provide: MatDialog, useValue: dialog },
      ],
    });
    component = TestBed.runInInjectionContext(() => new ChargeInitiationComponent());
  });

  it('starts with an available connector and no card', () => {
    select(connector('Available'), null);
    expect(component.startBlockReason()).toBeNull();

    component.startCharge();

    expect(dialog.open).toHaveBeenCalled();
    const data = dialog.open.calls.mostRecent().args[1]!.data as { paymentMethodId?: string };
    expect(data.paymentMethodId).toBeUndefined();
  });

  it('passes the selected usable card to the dialog', () => {
    select(connector('Available'), card(0));
    component.startCharge();
    const data = dialog.open.calls.mostRecent().args[1]!.data as { paymentMethodId?: string };
    expect(data.paymentMethodId).toBe('card-1234');
  });

  it('blocks start for the actual reason', () => {
    const cases: [Connector | null, UserPaymentMethod | null, string][] = [
      [null, null, 'chargeInitiation.noFreeConnector'],
      [connector('Charging'), null, 'chargeInitiation.connectorUnavailable'],
      [connector('Available'), card(2), 'chargeInitiation.paymentMethodFailed'],
    ];
    for (const [c, m, reason] of cases) {
      select(c, m);
      expect(component.canStartCharge()).toBeFalse();
      component.startCharge();
      expect(notifications.warning).toHaveBeenCalledWith(reason);
    }
    expect(dialog.open).not.toHaveBeenCalled();
  });

  it('selects the only free connector for the user', () => {
    component.loadStationDetail('CP1');
    stationDetail$.next({
      charge_point_id: 'CP1',
      is_online: true,
      connectors: [connector('Charging', 1), connector('Available', 2)],
    } as unknown as StationDetail);

    expect(component.selectedConnector()?.connector_id).toBe(2);
    expect(component.canStartCharge()).toBeTrue();
  });

  it('asks to choose when several connectors are free', () => {
    component.loadStationDetail('CP1');
    stationDetail$.next({
      charge_point_id: 'CP1',
      is_online: true,
      connectors: [connector('Available', 1), connector('Available', 2)],
    } as unknown as StationDetail);

    expect(component.selectedConnector()).toBeNull();
    expect(component.startBlockReason()).toBe('chargeInitiation.chooseConnector');
  });

  it('names an offline station as the reason', () => {
    component.loadStationDetail('CP1');
    stationDetail$.next({
      charge_point_id: 'CP1',
      is_online: false,
      connectors: [connector('Unavailable', 1)],
    } as unknown as StationDetail);

    expect(component.startBlockReason()).toBe('chargeInitiation.stationOffline');
  });
});
