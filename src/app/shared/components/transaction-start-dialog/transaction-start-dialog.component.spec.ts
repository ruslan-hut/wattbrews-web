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

  const create = async (data: TransactionStartDialogData) => {
    ws = {
      sendCommand: jasmine.createSpy('sendCommand').and.resolveTo(),
      messages$: new Subject<WsResponse>(),
      connectionState: signal(ConnectionState.Connected),
    };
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
        { provide: MatDialogRef, useValue: { close: () => undefined } },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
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
});
