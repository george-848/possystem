import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  containsLegacyBrandName,
  replaceLegacyBrandName,
} from '../lib/brandUtils';
import { recordAuditLog } from './auditService';

export { containsLegacyBrandName, replaceLegacyBrandName };

export interface BrandMigrationResult {
  updatedDocs: number;
  details: string[];
}

export async function migrateOrganizationLegacyBrand(params: {
  organizationId: string;
  canManageSettings?: boolean;
  canManageBranches?: boolean;
  canManageIntegrations?: boolean;
  isPlatformAdmin?: boolean;
}): Promise<BrandMigrationResult> {
  const { organizationId } = params;
  const allowSettings = Boolean(params.canManageSettings || params.isPlatformAdmin);
  const allowBranches = Boolean(params.canManageBranches || params.isPlatformAdmin);
  const allowIntegrations = Boolean(params.canManageIntegrations || params.isPlatformAdmin);

  const details: string[] = [];
  let updatedDocs = 0;

  // 1. Organization root doc
  if (allowSettings) {
    try {
      const orgRef = doc(db, 'organizations', organizationId);
      const orgSnap = await getDoc(orgRef);
      if (orgSnap.exists()) {
        const orgData = orgSnap.data() as Record<string, unknown>;
        const businessName = typeof orgData.businessName === 'string' ? orgData.businessName : '';
        if (containsLegacyBrandName(businessName)) {
          await updateDoc(orgRef, {
            businessName: replaceLegacyBrandName(businessName),
            updatedAt: serverTimestamp(),
          });
          updatedDocs++;
          details.push(`organizations/${organizationId}`);
        }
      }
    } catch {
      // Skip if restricted or offline
    }

    // 2. Tenant record
    try {
      const tenantRef = doc(db, 'tenants', organizationId);
      const tenantSnap = await getDoc(tenantRef);
      if (tenantSnap.exists()) {
        const tenantData = tenantSnap.data() as {
          businessName?: string;
          branding?: { primaryColor?: string; receiptTagline?: string };
        };
        const tenantUpdates: Record<string, unknown> = {};
        if (containsLegacyBrandName(tenantData.businessName)) {
          tenantUpdates.businessName = replaceLegacyBrandName(tenantData.businessName!);
        }
        if (containsLegacyBrandName(tenantData.branding?.receiptTagline)) {
          tenantUpdates.branding = {
            ...(tenantData.branding || {}),
            receiptTagline: replaceLegacyBrandName(tenantData.branding!.receiptTagline!),
          };
        }
        if (Object.keys(tenantUpdates).length > 0) {
          await updateDoc(tenantRef, {
            ...tenantUpdates,
            updatedAt: serverTimestamp(),
          });
          updatedDocs++;
          details.push(`tenants/${organizationId}`);
        }
      }
    } catch {
      // Skip if restricted
    }

    // 3. System Settings (receipt headers, footers, WhatsApp footers)
    try {
      const settingsSnap = await getDocs(
        query(collection(db, 'systemSettings'), where('organizationId', '==', organizationId))
      );
      for (const sDoc of settingsSnap.docs) {
        const sData = sDoc.data() as Record<string, unknown>;
        const updates: Record<string, unknown> = {};
        for (const field of ['receiptHeader', 'receiptFooter', 'whatsappReceiptFooter', 'returnPolicy']) {
          const val = sData[field];
          if (typeof val === 'string' && containsLegacyBrandName(val)) {
            updates[field] = replaceLegacyBrandName(val);
          }
        }
        if (Object.keys(updates).length > 0) {
          await updateDoc(sDoc.ref, {
            ...updates,
            updatedAt: serverTimestamp(),
          });
          updatedDocs++;
          details.push(`systemSettings/${sDoc.id}`);
        }
      }
    } catch {
      // Skip if restricted
    }
  }

  // 4. Branches
  if (allowBranches) {
    try {
      const branchSnap = await getDocs(
        query(collection(db, 'branches'), where('organizationId', '==', organizationId))
      );
      for (const bDoc of branchSnap.docs) {
        const bData = bDoc.data() as Record<string, unknown>;
        if (typeof bData.branchName === 'string' && containsLegacyBrandName(bData.branchName)) {
          await updateDoc(bDoc.ref, {
            branchName: replaceLegacyBrandName(bData.branchName),
            updatedAt: serverTimestamp(),
          });
          updatedDocs++;
          details.push(`branches/${bDoc.id}`);
        }
      }
    } catch {
      // Skip if restricted
    }
  }

  // 5. Storefront, Webhooks & Custom Reports
  if (allowSettings || allowIntegrations) {
    try {
      const sfRef = doc(db, 'storefrontConfigs', organizationId);
      const sfSnap = await getDoc(sfRef);
      if (sfSnap.exists()) {
        const sfData = sfSnap.data() as Record<string, unknown>;
        const updates: Record<string, unknown> = {};
        for (const field of ['storeName', 'tagline', 'description']) {
          const val = sfData[field];
          if (typeof val === 'string' && containsLegacyBrandName(val)) {
            updates[field] = replaceLegacyBrandName(val);
          }
        }
        if (Object.keys(updates).length > 0) {
          await updateDoc(sfRef, {
            ...updates,
            updatedAt: serverTimestamp(),
          });
          updatedDocs++;
          details.push(`storefrontConfigs/${organizationId}`);
        }
      }
    } catch {
      // Skip if restricted or absent
    }

    try {
      const whSnap = await getDocs(
        query(collection(db, 'webhookEndpoints'), where('organizationId', '==', organizationId))
      );
      for (const wDoc of whSnap.docs) {
        const wData = wDoc.data() as Record<string, unknown>;
        const updates: Record<string, unknown> = {};
        if (typeof wData.name === 'string' && containsLegacyBrandName(wData.name)) {
          updates.name = replaceLegacyBrandName(wData.name);
        }
        if (typeof wData.targetUrl === 'string' && containsLegacyBrandName(wData.targetUrl)) {
          updates.targetUrl = replaceLegacyBrandName(wData.targetUrl);
        }
        if (Object.keys(updates).length > 0) {
          await updateDoc(wDoc.ref, {
            ...updates,
            updatedAt: serverTimestamp(),
          });
          updatedDocs++;
          details.push(`webhookEndpoints/${wDoc.id}`);
        }
      }
    } catch {
      // Skip if restricted
    }

    try {
      const repSnap = await getDocs(
        query(collection(db, 'customReports'), where('organizationId', '==', organizationId))
      );
      for (const rDoc of repSnap.docs) {
        const rData = rDoc.data() as Record<string, unknown>;
        if (typeof rData.name === 'string' && containsLegacyBrandName(rData.name)) {
          await updateDoc(rDoc.ref, {
            name: replaceLegacyBrandName(rData.name),
            updatedAt: serverTimestamp(),
          });
          updatedDocs++;
          details.push(`customReports/${rDoc.id}`);
        }
      }
    } catch {
      // Skip if restricted
    }
  }

  if (updatedDocs > 0) {
    try {
      await recordAuditLog({
        organizationId,
        action: 'organization.brand_standardized',
        resourceType: 'organization',
        resourceId: organizationId,
        details: `Standardized ${updatedDocs} Firestore record(s) to SkymaxPOS: ${details.join(', ')}`,
      });
    } catch {
      // Best-effort audit log
    }
  }

  return { updatedDocs, details };
}

export async function migrateAllPlatformLegacyBrands(): Promise<{
  updatedDocs: number;
  tenantsScanned: number;
  details: string[];
}> {
  const tenantsSnap = await getDocs(collection(db, 'tenants'));
  let updatedDocs = 0;
  const details: string[] = [];

  for (const tDoc of tenantsSnap.docs) {
    const res = await migrateOrganizationLegacyBrand({
      organizationId: tDoc.id,
      isPlatformAdmin: true,
    });
    updatedDocs += res.updatedDocs;
    details.push(...res.details);
  }

  return {
    updatedDocs,
    tenantsScanned: tenantsSnap.size,
    details,
  };
}
