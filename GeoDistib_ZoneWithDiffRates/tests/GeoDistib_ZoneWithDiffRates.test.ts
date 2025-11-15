import { describe, it, expect, beforeEach } from 'vitest';

// Mock accounts
const accounts = {
  deployer: 'ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM',
  creator: 'ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5',
  licensee1: 'ST2CY5V39NHDPWSXMW9QDT3HC3GD6Q6XX4CFRK9AG',
  licensee2: 'ST2JHG361ZXG51QTKY2NQCVBPPRRE2KZB1HR05NNC',
};

// Simulated contract state
let contractState = {
  ipNonce: 0,
  zoneNonce: 0,
  licenseNonce: 0,
  geographicZones: new Map(),
  ipAssets: new Map(),
  ipZoneRates: new Map(),
  licenses: new Map(),
  licenseUsageLog: new Map(),
  revenueByZone: new Map(),
  stxBalances: new Map(),
  currentTime: Date.now(),
};

// Initialize balances
contractState.stxBalances.set(accounts.creator, 1000000);
contractState.stxBalances.set(accounts.licensee1, 500000);
contractState.stxBalances.set(accounts.licensee2, 500000);

// Mock contract functions
const contract = {
  callPublic(method, args, sender) {
    switch (method) {
      case 'create-zone':
        contractState.zoneNonce++;
        const zoneId = contractState.zoneNonce;
        if (sender !== accounts.deployer) return { type: 'error', value: 100 };
        if (args[4] <= 0) return { type: 'error', value: 109 };
        
        contractState.geographicZones.set(zoneId, {
          zoneName: args[0],
          zoneCode: args[1],
          description: args[2],
          tierLevel: args[3],
          baseRateMultiplier: args[4],
          isActive: true,
          createdBy: sender,
        });
        return { type: 'ok', value: zoneId };

      case 'register-ip-asset':
        contractState.ipNonce++;
        const ipId = contractState.ipNonce;
        if (args[3] <= 0) return { type: 'error', value: 109 };
        
        contractState.ipAssets.set(ipId, {
          owner: sender,
          title: args[0],
          description: args[1],
          assetType: args[2],
          basePrice: args[3],
          isActive: true,
          totalRevenue: 0,
          licenseCount: 0,
        });
        return { type: 'ok', value: ipId };

      case 'set-zone-rate':
        const setIpId = args[0];
        const setZoneId = args[1];
        const ip = contractState.ipAssets.get(setIpId);
        const zone = contractState.geographicZones.get(setZoneId);
        
        if (!ip) return { type: 'error', value: 101 };
        if (!zone) return { type: 'error', value: 101 };
        if (sender !== ip.owner) return { type: 'error', value: 102 };
        if (!zone.isActive) return { type: 'error', value: 108 };
        
        const rateKey = `${setIpId}-${setZoneId}`;
        contractState.ipZoneRates.set(rateKey, {
          customRate: args[3],
          rateType: args[2],
          usageLimit: args[4],
          currentUsage: 0,
          totalRevenue: 0,
        });
        return { type: 'ok', value: true };

      case 'purchase-license':
        const purchaseIpId = args[0];
        const purchaseZoneId = args[1];
        const purchaseIp = contractState.ipAssets.get(purchaseIpId);
        const purchaseZone = contractState.geographicZones.get(purchaseZoneId);
        
        if (!purchaseIp) return { type: 'error', value: 101 };
        if (!purchaseZone) return { type: 'error', value: 101 };
        if (!purchaseIp.isActive) return { type: 'error', value: 104 };
        if (!purchaseZone.isActive) return { type: 'error', value: 108 };
        
        const rateKey = `${purchaseIpId}-${purchaseZoneId}`;
        const zoneRate = contractState.ipZoneRates.get(rateKey);
        
        // Check if zone is blocked
        if (zoneRate && zoneRate.rateType === 3) {
          return { type: 'error', value: 108 };
        }
        
        // Calculate final price
        let finalPrice;
        if (zoneRate && zoneRate.rateType === 1) {
          finalPrice = zoneRate.customRate;
        } else if (zoneRate && zoneRate.rateType === 2) {
          finalPrice = 0; // Free
        } else {
          finalPrice = Math.floor((purchaseIp.basePrice * purchaseZone.baseRateMultiplier) / 100);
        }
        
        // Check balance
        const licenseeBalance = contractState.stxBalances.get(sender);
        if (licenseeBalance < finalPrice) return { type: 'error', value: 105 };
        
        // Transfer payment
        contractState.stxBalances.set(sender, licenseeBalance - finalPrice);
        const ownerBalance = contractState.stxBalances.get(purchaseIp.owner);
        contractState.stxBalances.set(purchaseIp.owner, ownerBalance + finalPrice);
        
        // Create license
        contractState.licenseNonce++;
        const licenseId = contractState.licenseNonce;
        const currentTime = contractState.currentTime;
        const expiresAt = args[2] === 1 ? currentTime + (args[3] * 86400000) : 0;
        
        contractState.licenses.set(licenseId, {
          ipId: purchaseIpId,
          zoneId: purchaseZoneId,
          licensee: sender,
          licenseType: args[2],
          amountPaid: finalPrice,
          durationDays: args[3],
          usesRemaining: args[2] === 0 ? args[4] : 0,
          issuedAt: currentTime,
          expiresAt: expiresAt,
          isActive: true,
          usageCount: 0,
        });
        
        // Update IP stats
        purchaseIp.totalRevenue += finalPrice;
        purchaseIp.licenseCount += 1;
        
        // Update zone revenue
        const revenueKey = `${purchaseIpId}-${purchaseZoneId}`;
        const existing = contractState.revenueByZone.get(revenueKey);
        if (existing) {
          existing.totalRevenue += finalPrice;
          existing.licenseCount += 1;
        } else {
          contractState.revenueByZone.set(revenueKey, {
            totalRevenue: finalPrice,
            licenseCount: 1,
          });
        }
        
        return { type: 'ok', value: licenseId };

      case 'record-usage':
        const recordLicenseId = args[0];
        const license = contractState.licenses.get(recordLicenseId);
        
        if (!license) return { type: 'error', value: 101 };
        if (sender !== license.licensee) return { type: 'error', value: 102 };
        if (!license.isActive) return { type: 'error', value: 104 };
        
        // Check expiry
        if (license.licenseType === 1 && contractState.currentTime > license.expiresAt) {
          return { type: 'error', value: 107 };
        }
        
        // Check uses remaining
        if (license.licenseType === 0 && license.usesRemaining <= 0) {
          return { type: 'error', value: 107 };
        }
        
        const newUsageId = license.usageCount + 1;
        const usageKey = `${recordLicenseId}-${newUsageId}`;
        
        contractState.licenseUsageLog.set(usageKey, {
          usedAt: contractState.currentTime,
          usageType: args[1],
          metadata: args[2],
        });
        
        license.usageCount = newUsageId;
        if (license.licenseType === 0) {
          license.usesRemaining -= 1;
        }
        
        return { type: 'ok', value: newUsageId };

      case 'revoke-license':
        const revokeLicenseId = args[0];
        const revokeLicense = contractState.licenses.get(revokeLicenseId);
        
        if (!revokeLicense) return { type: 'error', value: 101 };
        const revokeIp = contractState.ipAssets.get(revokeLicense.ipId);
        if (sender !== revokeIp.owner) return { type: 'error', value: 102 };
        
        revokeLicense.isActive = false;
        return { type: 'ok', value: true };

      default:
        return { type: 'error', value: 999 };
    }
  },

  callReadOnly(method, args) {
    switch (method) {
      case 'get-zone':
        const zone = contractState.geographicZones.get(args[0]);
        return zone ? { type: 'some', value: zone } : { type: 'none' };

      case 'get-ip-asset':
        const ip = contractState.ipAssets.get(args[0]);
        return ip ? { type: 'some', value: ip } : { type: 'none' };

      case 'get-zone-rate':
        const rateKey = `${args[0]}-${args[1]}`;
        const rate = contractState.ipZoneRates.get(rateKey);
        return rate ? { type: 'some', value: rate } : { type: 'none' };

      case 'get-license':
        const license = contractState.licenses.get(args[0]);
        return license ? { type: 'some', value: license } : { type: 'none' };

      case 'get-license-usage':
        const usageKey = `${args[0]}-${args[1]}`;
        const usage = contractState.licenseUsageLog.get(usageKey);
        return usage ? { type: 'some', value: usage } : { type: 'none' };

      case 'get-zone-revenue':
        const revKey = `${args[0]}-${args[1]}`;
        const revenue = contractState.revenueByZone.get(revKey);
        return revenue ? { type: 'some', value: revenue } : { type: 'none' };

      case 'calculate-license-price':
        const calcIp = contractState.ipAssets.get(args[0]);
        const calcZone = contractState.geographicZones.get(args[1]);
        if (!calcIp || !calcZone) return { type: 'error', value: 101 };
        
        const calcRateKey = `${args[0]}-${args[1]}`;
        const calcRate = contractState.ipZoneRates.get(calcRateKey);
        
        let price;
        if (calcRate && calcRate.rateType === 1) {
          price = calcRate.customRate;
        } else if (calcRate && calcRate.rateType === 2) {
          price = 0;
        } else {
          price = Math.floor((calcIp.basePrice * calcZone.baseRateMultiplier) / 100);
        }
        return { type: 'ok', value: price };

      case 'is-license-valid':
        const validLicense = contractState.licenses.get(args[0]);
        if (!validLicense) return { type: 'error', value: 101 };
        
        const isValid = validLicense.isActive &&
          (validLicense.licenseType !== 1 || contractState.currentTime <= validLicense.expiresAt) &&
          (validLicense.licenseType !== 0 || validLicense.usesRemaining > 0);
        
        return { type: 'ok', value: isValid };

      default:
        return null;
    }
  },
};

describe('Geographic IP Distribution Contract Tests', () => {
  beforeEach(() => {
    // Reset contract state
    contractState = {
      ipNonce: 0,
      zoneNonce: 0,
      licenseNonce: 0,
      geographicZones: new Map(),
      ipAssets: new Map(),
      ipZoneRates: new Map(),
      licenses: new Map(),
      licenseUsageLog: new Map(),
      revenueByZone: new Map(),
      stxBalances: new Map(),
      currentTime: Date.now(),
    };
    
    contractState.stxBalances.set(accounts.creator, 1000000);
    contractState.stxBalances.set(accounts.licensee1, 500000);
    contractState.stxBalances.set(accounts.licensee2, 500000);
  });

  it('should create geographic zones', () => {
    const result = contract.callPublic(
      'create-zone',
      ['North America', 'NA', 'USA, Canada, Mexico', 1, 100],
      accounts.deployer
    );

    expect(result.type).toBe('ok');
    expect(result.value).toBe(1);

    const zone = contract.callReadOnly('get-zone', [1]);
    expect(zone.type).toBe('some');
    expect(zone.value.zoneName).toBe('North America');
    expect(zone.value.baseRateMultiplier).toBe(100);
  });

  it('should register IP asset', () => {
    const result = contract.callPublic(
      'register-ip-asset',
      ['My Song', 'Original music track', 'music', 10000],
      accounts.creator
    );

    expect(result.type).toBe('ok');
    expect(result.value).toBe(1);

    const ip = contract.callReadOnly('get-ip-asset', [1]);
    expect(ip.type).toBe('some');
    expect(ip.value.title).toBe('My Song');
    expect(ip.value.basePrice).toBe(10000);
  });

  it('should set custom rate for specific zone', () => {
    // Create zone and IP
    contract.callPublic(
      'create-zone',
      ['Asia Pacific', 'APAC', 'Asia region', 2, 60],
      accounts.deployer
    );
    contract.callPublic(
      'register-ip-asset',
      ['Software License', 'Enterprise software', 'software', 50000],
      accounts.creator
    );

    // Set custom rate
    const result = contract.callPublic(
      'set-zone-rate',
      [1, 1, 1, 25000, 0], // rate-type: 1 (custom), custom-rate: 25000
      accounts.creator
    );

    expect(result.type).toBe('ok');

    const rate = contract.callReadOnly('get-zone-rate', [1, 1]);
    expect(rate.type).toBe('some');
    expect(rate.value.customRate).toBe(25000);
    expect(rate.value.rateType).toBe(1);
  });

  it('should calculate zone-based pricing', () => {
    // Create zone with 150% multiplier
    contract.callPublic(
      'create-zone',
      ['Premium Zone', 'PZ', 'High-value market', 1, 150],
      accounts.deployer
    );
    contract.callPublic(
      'register-ip-asset',
      ['Patent', 'Tech patent', 'patent', 100000],
      accounts.creator
    );

    const price = contract.callReadOnly('calculate-license-price', [1, 1]);
    expect(price.type).toBe('ok');
    expect(price.value).toBe(150000); // 100000 * 150 / 100
  });

  it('should purchase license with zone-based pricing', () => {
    // Setup
    contract.callPublic(
      'create-zone',
      ['Latin America', 'LATAM', 'South America region', 3, 40],
      accounts.deployer
    );
    contract.callPublic(
      'register-ip-asset',
      ['Video Content', 'HD video', 'video', 20000],
      accounts.creator
    );

    const initialCreatorBalance = contractState.stxBalances.get(accounts.creator);
    const initialLicenseeBalance = contractState.stxBalances.get(accounts.licensee1);

    // Purchase license (type: 1 = time-based, 30 days)
    const result = contract.callPublic(
      'purchase-license',
      [1, 1, 1, 30, 0],
      accounts.licensee1
    );

    expect(result.type).toBe('ok');
    expect(result.value).toBe(1);

    // Check price: 20000 * 40 / 100 = 8000
    const expectedPrice = 8000;
    expect(contractState.stxBalances.get(accounts.creator)).toBe(
      initialCreatorBalance + expectedPrice
    );
    expect(contractState.stxBalances.get(accounts.licensee1)).toBe(
      initialLicenseeBalance - expectedPrice
    );

    const license = contract.callReadOnly('get-license', [1]);
    expect(license.value.amountPaid).toBe(expectedPrice);
  });

  it('should handle free zone access', () => {
    // Setup
    contract.callPublic(
      'create-zone',
      ['Educational Zone', 'EDU', 'Schools and universities', 4, 0],
      accounts.deployer
    );
    contract.callPublic(
      'register-ip-asset',
      ['Educational Content', 'Learning material', 'document', 15000],
      accounts.creator
    );

    // Set as free (rate-type: 2)
    contract.callPublic(
      'set-zone-rate',
      [1, 1, 2, 0, 0],
      accounts.creator
    );

    const initialBalance = contractState.stxBalances.get(accounts.licensee1);

    // Purchase license
    const result = contract.callPublic(
      'purchase-license',
      [1, 1, 2, 0, 0], // unlimited license
      accounts.licensee1
    );

    expect(result.type).toBe('ok');
    expect(contractState.stxBalances.get(accounts.licensee1)).toBe(initialBalance); // No charge
  });

  it('should block access to restricted zones', () => {
    // Setup
    contract.callPublic(
      'create-zone',
      ['Restricted Zone', 'RZ', 'Blocked region', 4, 50],
      accounts.deployer
    );
    contract.callPublic(
      'register-ip-asset',
      ['Restricted Content', 'Limited access', 'content', 30000],
      accounts.creator
    );

    // Block zone (rate-type: 3)
    contract.callPublic(
      'set-zone-rate',
      [1, 1, 3, 0, 0],
      accounts.creator
    );

    // Try to purchase
    const result = contract.callPublic(
      'purchase-license',
      [1, 1, 1, 30, 0],
      accounts.licensee1
    );

    expect(result.type).toBe('error');
    expect(result.value).toBe(108); // err-zone-not-active
  });

  it('should record and track usage', () => {
    // Setup and purchase
    contract.callPublic(
      'create-zone',
      ['Zone A', 'ZA', 'Test zone', 1, 100],
      accounts.deployer
    );
    contract.callPublic(
      'register-ip-asset',
      ['Music Track', 'Pop song', 'music', 5000],
      accounts.creator
    );
    contract.callPublic(
      'purchase-license',
      [1, 1, 0, 0, 5], // single-use with 5 uses
      accounts.licensee1
    );

    // Record usage
    const result = contract.callPublic(
      'record-usage',
      [1, 'Stream', 'User played song'],
      accounts.licensee1
    );

    expect(result.type).toBe('ok');
    expect(result.value).toBe(1);

    const usage = contract.callReadOnly('get-license-usage', [1, 1]);
    expect(usage.type).toBe('some');
    expect(usage.value.usageType).toBe('Stream');

    const license = contract.callReadOnly('get-license', [1]);
    expect(license.value.usageCount).toBe(1);
    expect(license.value.usesRemaining).toBe(4);
  });

  it('should track revenue by zone', () => {
    // Setup
    contract.callPublic(
      'create-zone',
      ['Europe', 'EU', 'European Union', 1, 120],
      accounts.deployer
    );
    contract.callPublic(
      'register-ip-asset',
      ['App License', 'Mobile app', 'software', 40000],
      accounts.creator
    );

    // Multiple purchases
    contract.callPublic('purchase-license', [1, 1, 2, 0, 0], accounts.licensee1);
    contract.callPublic('purchase-license', [1, 1, 2, 0, 0], accounts.licensee2);

    const revenue = contract.callReadOnly('get-zone-revenue', [1, 1]);
    expect(revenue.type).toBe('some');
    expect(revenue.value.licenseCount).toBe(2);
    expect(revenue.value.totalRevenue).toBe(96000); // (40000 * 120 / 100) * 2
  });

  it('should revoke license', () => {
    // Setup
    contract.callPublic(
      'create-zone',
      ['Test Zone', 'TZ', 'Test', 1, 100],
      accounts.deployer
    );
    contract.callPublic(
      'register-ip-asset',
      ['Content', 'Test content', 'content', 10000],
      accounts.creator
    );
    contract.callPublic('purchase-license', [1, 1, 2, 0, 0], accounts.licensee1);

    // Revoke
    const result = contract.callPublic('revoke-license', [1], accounts.creator);

    expect(result.type).toBe('ok');

    const license = contract.callReadOnly('get-license', [1]);
    expect(license.value.isActive).toBe(false);
  });

  it('should validate license expiry for time-based licenses', () => {
    // Setup
    contract.callPublic(
      'create-zone',
      ['Zone', 'Z', 'Test', 1, 100],
      accounts.deployer
    );
    contract.callPublic(
      'register-ip-asset',
      ['Content', 'Test', 'content', 10000],
      accounts.creator
    );
    contract.callPublic('purchase-license', [1, 1, 1, 1, 0], accounts.licensee1); // 1 day

    // Move time forward past expiry
    contractState.currentTime += 2 * 86400000; // 2 days

    // Try to use expired license
    const result = contract.callPublic(
      'record-usage',
      [1, 'Use', 'Test'],
      accounts.licensee1
    );

    expect(result.type).toBe('error');
    expect(result.value).toBe(107); // err-license-expired
  });
});