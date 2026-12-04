import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { csrfProtection, requireCompanyMembership, requirePermission } from '../../middleware/companyAccess.js';
import { requirePlatformAccess } from '../../middleware/platformAccess.js';
import * as controller from './controller.js';

const router = Router();

// Provider webhooks
router.post('/:providerId/incoming', controller.receiveIncomingSms);
router.post('/:providerId/delivery', controller.receiveDeliveryReceipt);

// Company SMS APIs
router.use('/companies/:companyId/sms', authenticate, requireCompanyMembership, csrfProtection);
router.get('/companies/:companyId/sms/settings', requirePermission('company:read'), controller.getCompanySmsSettings);
router.patch('/companies/:companyId/sms/settings', requirePermission('company:update'), controller.updateCompanySmsSettings);
router.get('/companies/:companyId/sms/wallet', requirePermission('billing:read'), controller.getCompanySmsWallet);
router.get('/companies/:companyId/sms/wallet/transactions', requirePermission('billing:read'), controller.listCompanySmsWalletTransactions);
router.get('/companies/:companyId/sms/transactions', requirePermission('billing:read'), controller.listCompanySmsTransactions);
router.get('/companies/:companyId/sms/transactions/:transactionId', requirePermission('billing:read'), controller.getCompanySmsTransaction);
router.post('/companies/:companyId/sms/wallet/top-up', requirePermission('billing:manage'), controller.topUpCompanySmsWallet);

// Super Admin SMS APIs
router.use('/platform-admin/sms', authenticate);
router.get('/platform-admin/sms/settings', requirePlatformAccess('audit:read'), controller.getAdminSmsSettings);
router.patch('/platform-admin/sms/settings', requirePlatformAccess('companies:manage'), csrfProtection, controller.updateAdminSmsSettings);
router.get('/platform-admin/sms/providers', requirePlatformAccess('audit:read'), controller.listSmsProviders);
router.post('/platform-admin/sms/providers', requirePlatformAccess('companies:manage'), csrfProtection, controller.createSmsProvider);
router.patch('/platform-admin/sms/providers/:providerId', requirePlatformAccess('companies:manage'), csrfProtection, controller.updateSmsProvider);
router.get('/platform-admin/sms/pricing', requirePlatformAccess('audit:read'), controller.listSmsPricing);
router.post('/platform-admin/sms/pricing', requirePlatformAccess('companies:manage'), csrfProtection, controller.createSmsPricing);
router.get('/platform-admin/sms/transactions', requirePlatformAccess('audit:read'), controller.listAdminSmsTransactions);
router.get('/platform-admin/sms/transactions/:transactionId', requirePlatformAccess('audit:read'), controller.getAdminSmsTransaction);
router.get('/platform-admin/sms/profitability/overview', requirePlatformAccess('audit:read'), controller.smsProfitabilityOverview);
router.get('/platform-admin/sms/profitability/companies', requirePlatformAccess('audit:read'), controller.smsProfitabilityCompanies);
router.get('/platform-admin/sms/profitability/providers', requirePlatformAccess('audit:read'), controller.smsProfitabilityProviders);
router.get('/platform-admin/sms/provider-expenses', requirePlatformAccess('audit:read'), controller.listSmsProviderExpenses);
router.get('/platform-admin/sms/queues', requirePlatformAccess('audit:read'), controller.listSmsQueues);
router.get('/platform-admin/sms/audit-logs', requirePlatformAccess('audit:read'), controller.listSmsAuditLogs);

export default router;
