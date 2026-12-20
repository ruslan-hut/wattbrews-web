import { Component, OnInit, OnDestroy, signal, computed, inject, DestroyRef, ChangeDetectionStrategy } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { ChargePointService } from '../../../core/services/chargepoint.service';
import { UserInfoService } from '../../../core/services/user-info.service';
import { AuthService } from '../../../core/services/auth.service';
import { NotificationService } from '../../../core/services/notification.service';
import { SimpleTranslationService } from '../../../core/services/simple-translation.service';
import { StationDetail } from '../../../core/models/station-detail.model';
import { UserPaymentMethod } from '../../../core/models/user-info.model';
import { LoadingSpinnerComponent } from '../../../shared/components/loading-spinner/loading-spinner.component';
import { ErrorMessageComponent } from '../../../shared/components/error-message/error-message.component';
import { TransactionStartDialogComponent } from '../../../shared/components/transaction-start-dialog/transaction-start-dialog.component';
import { ConnectorUtils } from '../../../shared/utils/connector.utils';

@Component({
  selector: 'app-charge-initiation',
  imports: [
    MatIconModule,
    MatButtonModule,
    MatProgressSpinnerModule,
    MatDialogModule,
    LoadingSpinnerComponent,
    ErrorMessageComponent,
  ],
  templateUrl: './charge-initiation.component.html',
  styleUrl: './charge-initiation.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ChargeInitiationComponent implements OnInit, OnDestroy {
  private readonly chargePointService = inject(ChargePointService);
  readonly userInfoService = inject(UserInfoService);
  private readonly authService = inject(AuthService);
  private readonly notificationService = inject(NotificationService);
  protected readonly translationService = inject(SimpleTranslationService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);

  // Signals
  readonly loading = this.chargePointService.loading;
  readonly error = this.chargePointService.error;
  private readonly _stationDetail = signal<StationDetail | null>(null);
  readonly stationDetail = this._stationDetail.asReadonly();

  private readonly _selectedConnector = signal<StationDetail['connectors'][0] | null>(null);
  readonly selectedConnector = this._selectedConnector.asReadonly();

  private readonly _selectedPaymentMethod = signal<UserPaymentMethod | null>(null);
  readonly selectedPaymentMethod = this._selectedPaymentMethod.asReadonly();

  // Payment methods and plans are accessed directly from UserInfoService

  // Translation loading state
  protected readonly translationsLoading = signal(true);

  // Timeout for auth check
  private authCheckTimeout?: ReturnType<typeof setTimeout>;

  // Computed values
  readonly allConnectors = computed(() => 
    this._stationDetail()?.connectors || []
  );
  
  readonly availableConnectors = computed(() => 
    this._stationDetail()?.connectors.filter(c => ConnectorUtils.isAvailable(c.status)) || []
  );
  
  // No card is not a reason: the backend decides by plan whether one is needed.
  readonly startBlockReason = computed<string | null>(() => {
    const connector = this.selectedConnector();
    const method = this.selectedPaymentMethod();
    if (!connector) {
      if (this._stationDetail()?.is_online === false) return 'chargeInitiation.stationOffline';
      if (this.availableConnectors().length === 0) return 'chargeInitiation.noFreeConnector';
      return 'chargeInitiation.chooseConnector';
    }
    if (!ConnectorUtils.isAvailable(connector.status)) return 'chargeInitiation.connectorUnavailable';
    if (method && !this.isPaymentMethodUsable(method)) return 'chargeInitiation.paymentMethodFailed';
    return null;
  });

  readonly canStartCharge = computed(() => this.startBlockReason() === null);

  readonly startLabel = computed(() => {
    const connector = this.selectedConnector();
    return connector
      ? this.translationService.getReactive('chargeInitiation.startOnConnector', {
          id: this.getConnectorDisplayName(connector),
        })
      : this.translationService.getReactive('chargeInitiation.startCharge');
  });

  readonly usablePaymentMethods = computed(() =>
    this.userInfoService.getPaymentMethods().filter(m => this.isPaymentMethodUsable(m))
  );

  readonly activePlan = computed(() => {
    const plans = this.userInfoService.getPaymentPlans();
    return plans.find(p => p.is_default) ?? plans.find(p => p.is_active) ?? plans[0] ?? null;
  });

  isPaymentMethodUsable(method: UserPaymentMethod): boolean {
    return (method.fail_count ?? 0) <= 0;
  }

  ngOnInit() {
    // Initialize translations first
    this.initializeTranslations();
  }

  private async initializeTranslations(): Promise<void> {
    try {
      this.translationsLoading.set(true);
      await this.translationService.initializeTranslationsAsync();
      this.translationsLoading.set(false);
      
      // After translations are loaded, set up auth subscription
      this.setupAuthSubscription();
    } catch (error) {
      console.error('Failed to initialize translations:', error);
      this.translationsLoading.set(false);
      // Still set up auth subscription even if translations fail
      this.setupAuthSubscription();
    }
  }

  private setupAuthSubscription(): void {
    // Wait for authentication before loading any data
    this.authService.user$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(user => {
        if (user) {
          if (this.authCheckTimeout) {
            clearTimeout(this.authCheckTimeout);
          }

          // Load user info first to get payment methods and tariff data
          this.loadUserInfo();

          // Load station details
          this.route.params
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(params => {
              const pointId = params['id'];
              if (pointId) {
                this.loadStationDetail(pointId);
              }
            });
        } else {
          // Give Firebase auth time to restore session on page reload
          this.authCheckTimeout = setTimeout(() => {
            this.router.navigate(['/auth/login']);
          }, 1000);
        }
      });
  }

  ngOnDestroy() {
    if (this.authCheckTimeout) {
      clearTimeout(this.authCheckTimeout);
    }
  }

  loadStationDetail(pointId?: string) {
    const id = pointId || this.route.snapshot.params['id'];
    
    if (id) {
      this.chargePointService.getStationDetail(id).subscribe({
        next: (station) => {
          this._stationDetail.set(station);
          this.preselectSingleConnector(station);
        },
        error: (error) => {
          // Error loading station detail - handled by service
        }
      });
    }
  }

  loadUserInfo() {
    this.userInfoService.loadCurrentUserInfo({
      include_payment_methods: true,
      include_payment_plans: true
    }).subscribe({
      next: (userInfo) => {
        // UserInfoService handles data storage automatically
        
        // Preselect the default payment method using UserInfoService data
        this.preselectDefaultPaymentMethod(this.userInfoService.getPaymentMethods());
      },
      error: (error) => {
        // Error loading user info - handled by service
      }
    });
  }

  preselectDefaultPaymentMethod(paymentMethods: UserPaymentMethod[]) {
    if (!paymentMethods || paymentMethods.length === 0) {
      return;
    }
    const usable = paymentMethods.filter(m => this.isPaymentMethodUsable(m));
    if (usable.length === 0) {
      this._selectedPaymentMethod.set(null);
      return;
    }
    const defaultMethod = usable.find(m => m.is_default);
    this._selectedPaymentMethod.set(defaultMethod ?? usable[0]);
  }

  // One free connector is the only choice, so it is made for the user.
  private preselectSingleConnector(station: StationDetail) {
    const free = station.connectors.filter(c => ConnectorUtils.isAvailable(c.status));
    if (free.length === 1 && !this._selectedConnector()) {
      this._selectedConnector.set(free[0]);
    }
  }

  selectConnector(connector: StationDetail['connectors'][0]) {
    // Only allow selection of available connectors
    if (ConnectorUtils.isAvailable(connector.status)) {
      this._selectedConnector.set(connector);
    }
  }

  selectPaymentMethod(method: UserPaymentMethod) {
    if (!this.isPaymentMethodUsable(method)) {
      this.notificationService.warning(
        this.translationService.get('chargeInitiation.paymentMethodFailed')
      );
      return;
    }
    this._selectedPaymentMethod.set(method);
  }

  formatPrice(minor: number): string {
    return this.userInfoService.formatPriceFromMinor(minor);
  }

  getCardBrandName(cardBrand: string): string {
    return this.userInfoService.getCardBrandName(cardBrand);
  }

  formatExpiryDate(expiryDate: string): string {
    return this.userInfoService.formatExpiryDate(expiryDate);
  }

  statusCategory(status: string): string {
    return ConnectorUtils.getStatusCategory(status);
  }

  getConnectorDisplayName(connector: StationDetail['connectors'][0]): string {
    return connector.connector_id_name || connector.connector_id.toString();
  }

  isAvailable(status: string): boolean {
    return ConnectorUtils.isAvailable(status);
  }

  startCharge() {
    const blockReason = this.startBlockReason();
    if (blockReason) {
      this.notificationService.warning(this.translationService.get(blockReason));
      return;
    }

    const connector = this.selectedConnector();
    const paymentMethod = this.selectedPaymentMethod();
    const station = this.stationDetail();

    if (!connector || !station) {
      this.notificationService.error('Missing required information');
      return;
    }

    // Open transaction start dialog
    const dialogRef = this.dialog.open(TransactionStartDialogComponent, {
      data: {
        chargePointId: station.charge_point_id,
        connectorId: connector.connector_id,
        stationTitle: station.title,
        paymentMethodId: paymentMethod?.identifier
      },
      disableClose: true, // Prevent closing by clicking outside
      width: '500px',
      maxWidth: '95vw'
    });

    dialogRef.afterClosed().subscribe(result => {
      if (result && result.success) {
        console.log('Transaction started successfully with ID:', result.transactionId);
        // Navigation is handled by the dialog component
      } else {
        console.log('Transaction start cancelled or failed');
      }
    });
  }

  goBack() {
    // Use browser history to go back to the previous page
    // This will naturally return to dashboard if user came from dashboard,
    // or to station details if user came from station details
    this.location.back();
  }

  goToProfile() {
    this.router.navigate(['/profile/payment']);
  }
}
