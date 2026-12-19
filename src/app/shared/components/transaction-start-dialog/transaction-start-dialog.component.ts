import { Component, inject, signal, effect, untracked, OnInit, OnDestroy, DestroyRef, ChangeDetectionStrategy } from '@angular/core';

import { MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { WebsocketService } from '../../../core/services/websocket.service';
import { SimpleTranslationService } from '../../../core/services';
import { WsCommand, WsResponse, ResponseStatus, ResponseStage, ConnectionState } from '../../../core/models';
import { APP_CONSTANTS } from '../../../core/constants/app.constants';
import { startRefusal } from './start-refusal';

export interface TransactionStartDialogData {
  chargePointId: string;
  connectorId: number;
  stationTitle: string;
  paymentMethodId?: string;
}

interface TransactionStartState {
  status: 'initializing' | 'waiting' | 'success' | 'error';
  progress: number;
  info: string;
  errorMessage?: string;
  paymentAction?: boolean;
  transactionId?: number;
}

@Component({
  selector: 'app-transaction-start-dialog',
  imports: [
    MatDialogModule,
    MatProgressBarModule,
    MatIconModule,
    MatButtonModule
],
  templateUrl: './transaction-start-dialog.component.html',
  styleUrl: './transaction-start-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TransactionStartDialogComponent implements OnInit, OnDestroy {
  private readonly wsService = inject(WebsocketService);
  protected readonly translationService = inject(SimpleTranslationService);
  private readonly dialogRef = inject(MatDialogRef<TransactionStartDialogComponent>);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly data = signal<TransactionStartDialogData>(inject(MAT_DIALOG_DATA));
  protected readonly translationsLoading = signal(true);

  readonly state = signal<TransactionStartState>({
    status: 'initializing',
    progress: 0,
    info: ''
  });

  private autoCloseTimeout?: ReturnType<typeof setTimeout>;

  // Fails the dialog if no start-stage message arrives within the timeout
  // window. Reset on every incoming message so an active flow keeps it alive.
  private waitingTimeout?: ReturnType<typeof setTimeout>;

  // Surface WebSocket connection loss while waiting so the user understands
  // why progress stalled, instead of staring at a frozen modal.
  private readonly connectionMonitor = effect(() => {
    const connState = this.wsService.connectionState();

    untracked(() => {
      const status = this.state().status;
      if (status !== 'initializing' && status !== 'waiting') {
        return;
      }

      const infoKey =
        connState === ConnectionState.Connected
          ? 'transactionStart.preparing'
          : 'transactionStart.connectionLost';
      this.state.update(s => ({ ...s, info: this.translationService.getReactive(infoKey) }));
    });
  });

  ngOnInit(): void {
    this.initializeTranslations();
  }

  private async initializeTranslations(): Promise<void> {
    try {
      this.translationsLoading.set(true);
      await this.translationService.initializeTranslationsAsync();

      // Verify translations are actually loaded
      if (!this.translationService.areTranslationsLoaded()) {
        throw new Error('Translations not available after initialization');
      }

      this.translationsLoading.set(false);
      // Start transaction only after translations are loaded
      this.startTransaction();
    } catch (error) {
      console.error('Failed to initialize translations:', error);
      this.translationsLoading.set(false);
      // Start transaction anyway to prevent blocking
      this.startTransaction();
    }
  }

  ngOnDestroy(): void {
    if (this.autoCloseTimeout) {
      clearTimeout(this.autoCloseTimeout);
    }
    this.clearWaitingTimeout();
  }

  private async startTransaction(): Promise<void> {
    try {
      // Subscribe to websocket messages before sending command
      this.subscribeToMessages();

      // Send StartTransaction command
      const { chargePointId, connectorId, paymentMethodId } = this.data();
      await this.wsService.sendCommand(WsCommand.StartTransaction, {
        charge_point_id: chargePointId,
        connector_id: connectorId,
        ...(paymentMethodId ? { payment_method_id: paymentMethodId } : {})
      });

      // Update state to waiting
      this.state.update(s => ({
        ...s,
        status: 'waiting',
        info: this.translationService.getReactive('transactionStart.waiting')
      }));

      // Guard against the connection dropping before any response arrives
      this.startWaitingTimeout();

    } catch (error: any) {
      console.error('Failed to start transaction:', error);
      this.clearWaitingTimeout();
      this.state.set({
        status: 'error',
        progress: 0,
        info: '',
        errorMessage: error.message || this.translationService.getReactive('transactionStart.errorSendingCommand')
      });
    }
  }

  private startWaitingTimeout(): void {
    this.clearWaitingTimeout();
    this.waitingTimeout = setTimeout(
      () => this.handleTimeout(),
      APP_CONSTANTS.WEBSOCKET.TRANSACTION_START_TIMEOUT
    );
  }

  private clearWaitingTimeout(): void {
    if (this.waitingTimeout) {
      clearTimeout(this.waitingTimeout);
      this.waitingTimeout = undefined;
    }
  }

  private handleTimeout(): void {
    const status = this.state().status;
    if (status === 'success' || status === 'error') {
      return;
    }
    this.state.set({
      status: 'error',
      progress: 0,
      info: '',
      errorMessage: this.translationService.getReactive('transactionStart.timeout')
    });
  }

  private subscribeToMessages(): void {
    // Subscribe to all websocket messages and filter for start stage
    this.wsService.messages$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((message: WsResponse) => {
        // Only process messages related to the start stage
        if (message.stage !== ResponseStage.Start) {
          return;
        }

        console.log('Transaction start message received:', message);

        // Activity received - keep the dialog alive while the flow progresses
        this.startWaitingTimeout();

        switch (message.status) {
          case ResponseStatus.Waiting:
            this.handleWaitingMessage(message);
            break;
          case ResponseStatus.Success:
            this.handleSuccessMessage(message);
            break;
          case ResponseStatus.Error:
            this.handleErrorMessage(message);
            break;
        }
      });
  }

  private handleWaitingMessage(message: WsResponse): void {
    this.state.update(s => ({
      ...s,
      status: 'waiting',
      progress: message.progress || 0,
      info: this.translationService.getReactive('transactionStart.preparing')
    }));
  }

  private handleSuccessMessage(message: WsResponse): void {
    this.clearWaitingTimeout();
    this.state.set({
      status: 'success',
      progress: 100,
      info: this.translationService.getReactive('transactionStart.success'),
      transactionId: message.id
    });

    // Auto-close and navigate after 2 seconds
    this.autoCloseTimeout = setTimeout(() => {
      this.dialogRef.close({ success: true, transactionId: message.id });
      // Navigate to active sessions (will be implemented later)
      this.router.navigate(['/sessions/active']);
    }, 2000);
  }

  private handleErrorMessage(message: WsResponse): void {
    this.clearWaitingTimeout();
    const refusal = startRefusal(message.info);
    this.state.set({
      status: 'error',
      progress: 0,
      info: '',
      errorMessage: this.translationService.getReactive(refusal.key),
      paymentAction: refusal.paymentAction
    });
  }

  protected getIcon(): string {
    const status = this.state().status;
    switch (status) {
      case 'initializing':
      case 'waiting':
        return 'hourglass_empty';
      case 'success':
        return 'check_circle';
      case 'error':
        return 'error';
      default:
        return 'info';
    }
  }

  protected getIconClass(): string {
    return this.state().status;
  }

  protected getTitle(): string {
    const status = this.state().status;
    switch (status) {
      case 'initializing':
        return this.translationService.getReactive('transactionStart.initializing');
      case 'waiting':
        return this.translationService.getReactive('transactionStart.startingTransaction');
      case 'success':
        return this.translationService.getReactive('transactionStart.transactionStarted');
      case 'error':
        return this.translationService.getReactive('transactionStart.failed');
      default:
        return '';
    }
  }

  protected getProgressMode(): 'determinate' | 'indeterminate' {
    return this.state().status === 'initializing' ? 'indeterminate' : 'determinate';
  }

  protected getProgressColor(): 'primary' | 'accent' | 'warn' {
    const status = this.state().status;
    if (status === 'error') return 'warn';
    if (status === 'success') return 'accent';
    return 'primary';
  }

  protected getMessageClass(): string {
    return this.state().status;
  }

  protected getStatusMessage(): string {
    const status = this.state().status;
    const info = this.state().info;

    if (info) return info;

    switch (status) {
      case 'initializing':
        return this.translationService.getReactive('transactionStart.sendingCommand');
      case 'waiting':
        return this.translationService.getReactive('transactionStart.waitingForResponse');
      case 'success':
        return this.translationService.getReactive('transactionStart.redirecting');
      default:
        return '';
    }
  }

  protected retry(): void {
    // Reset state and try again
    this.state.set({
      status: 'initializing',
      progress: 0,
      info: ''
    });
    this.startTransaction();
  }

  protected openPaymentMethods(): void {
    this.dialogRef.close({ success: false });
    this.router.navigate(['/profile/payment']);
  }

  protected close(): void {
    this.dialogRef.close({ success: false });
  }
}

