import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router } from '@angular/router';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { Subject } from 'rxjs';
import {
  TransactionStartDialogComponent,
  TransactionStartDialogData,
} from './transaction-start-dialog.component';
import { WebsocketService } from '../../../core/services/websocket.service';
import { SimpleTranslationService } from '../../../core/services';
import {
  ConnectionState,
  ResponseStage,
  ResponseStatus,
  WsCommand,
  WsResponse,
} from '../../../core/models';

describe('TransactionStartDialogComponent', () => {
  let ws: { sendCommand: jasmine.Spy; messages$: Subject<WsResponse>; connectionState: unknown };
  let dialogRef: { close: jasmine.Spy };
  let router: { navigate: jasmine.Spy };

  const create = async (data: TransactionStartDialogData) => {
    ws = {
      sendCommand: jasmine.createSpy('sendCommand').and.resolveTo(),
      messages$: new Subject<WsResponse>(),
      connectionState: signal(ConnectionState.Connected),
    };
    dialogRef = { close: jasmine.createSpy('close') };
    router = { navigate: jasmine.createSpy('navigate').and.resolveTo(true) };
    TestBed.configureTestingModule({
      providers: [
        { provide: WebsocketService, useValue: ws },
        {
          provide: SimpleTranslationService,
          useValue: {
            initializeTranslationsAsync: () => Promise.resolve(),
            areTranslationsLoaded: () => true,
            getReactive: (k: string) => k,
          },
        },
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: Router, useValue: router },
        { provide: MAT_DIALOG_DATA, useValue: data },
      ],
    });
    const component = TestBed.runInInjectionContext(() => new TransactionStartDialogComponent());
    component.ngOnInit();
    await new Promise((r) => setTimeout(r));
    return component;
  };

  afterEach(() => TestBed.resetTestingModule());

  it('omits payment_method_id when no card is chosen', async () => {
    const c = await create({ chargePointId: 'CP1', connectorId: 1, stationTitle: 'S' });
    expect(ws.sendCommand).toHaveBeenCalledWith(WsCommand.StartTransaction, {
      charge_point_id: 'CP1',
      connector_id: 1,
    });
    c.ngOnDestroy();
  });

  it('sends payment_method_id when a card is chosen', async () => {
    const c = await create({
      chargePointId: 'CP1',
      connectorId: 1,
      stationTitle: 'S',
      paymentMethodId: 'card-1',
    });
    expect(ws.sendCommand).toHaveBeenCalledWith(WsCommand.StartTransaction, {
      charge_point_id: 'CP1',
      connector_id: 1,
      payment_method_id: 'card-1',
    });
    c.ngOnDestroy();
  });

  it('shows the refusal at once on a start-stage error', async () => {
    const c = await create({ chargePointId: 'CP1', connectorId: 1, stationTitle: 'S' });
    ws.messages$.next({
      status: ResponseStatus.Error,
      stage: ResponseStage.Start,
      info: 'no payment method',
      id: -1,
    });
    expect(c.state().status).toBe('error');
    c.ngOnDestroy();
  });

  const refuse = (info: string | undefined) =>
    ws.messages$.next({
      status: ResponseStatus.Error,
      stage: ResponseStage.Start,
      info,
      id: -1,
    } as WsResponse);

  const refusals: [string, string, boolean][] = [
    ['No usable payment card. Add a new card or contact support.', 'noCard', true],
    ['The selected card failed on a previous payment. Choose another card.', 'cardFailed', true],
    ['The selected card expires within a month. Add a new card.', 'cardExpiring', true],
    ['The selected card was not found. Choose another card.', 'cardNotFound', false],
    ['Your previous session could not be paid. Update your payment method.', 'unpaidSession', true],
    [
      'Payment for your previous session is still being processed. Try again in a minute.',
      'paymentPending',
      false,
    ],
    [
      'The charging station is unavailable or did not accept the command. Try again later.',
      'stationUnavailable',
      false,
    ],
    ['The session could not be started. Try again later or contact support.', 'generic', false],
    ['timeout', 'stationDidNotStart', false],
  ];

  refusals.forEach(([info, reason, paymentAction]) => {
    it(`shows the reason for "${info}"`, async () => {
      const c = await create({ chargePointId: 'CP1', connectorId: 1, stationTitle: 'S' });
      refuse(info);
      expect(c.state().status).toBe('error');
      expect(c.state().errorMessage).toBe(`transactionStart.reasons.${reason}`);
      expect(!!c.state().paymentAction).toBe(paymentAction);
      c.ngOnDestroy();
    });
  });

  [
    ['an unknown', 'something else'],
    ['an empty', ''],
    ['a missing', undefined],
  ].forEach(([label, info]) => {
    it(`falls back to the general error on ${label} info`, async () => {
      const c = await create({ chargePointId: 'CP1', connectorId: 1, stationTitle: 'S' });
      refuse(info);
      expect(c.state().status).toBe('error');
      expect(c.state().errorMessage).toBe('transactionStart.errorOccurred');
      expect(c.state().paymentAction).toBeFalse();
      c.ngOnDestroy();
    });
  });

  it('opens payment methods and closes the dialog', async () => {
    const c = await create({ chargePointId: 'CP1', connectorId: 1, stationTitle: 'S' });
    refuse('No usable payment card. Add a new card or contact support.');
    (c as unknown as { openPaymentMethods(): void }).openPaymentMethods();
    expect(dialogRef.close).toHaveBeenCalledWith({ success: false });
    expect(router.navigate).toHaveBeenCalledWith(['/profile/payment']);
    c.ngOnDestroy();
  });

  it('shows success with the transaction id', async () => {
    const c = await create({ chargePointId: 'CP1', connectorId: 1, stationTitle: 'S' });
    ws.messages$.next({
      status: ResponseStatus.Success,
      stage: ResponseStage.Start,
      id: 42,
    } as WsResponse);
    expect(c.state().status).toBe('success');
    expect(c.state().transactionId).toBe(42);
    expect(c.state().errorMessage).toBeUndefined();
    c.ngOnDestroy();
  });
});
