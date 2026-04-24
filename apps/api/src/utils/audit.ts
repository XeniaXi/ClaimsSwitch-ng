import prisma from '../config/database';

export const logAudit = async (data: {
  tenantId?: string;
  hospitalId?: string;
  userId?: string;
  action: string;
  resource: string;
  resourceId?: string;
  metadata?: any;
}) => {
  try {
    await prisma.auditLog.create({
      data: {
        tenantId: data.tenantId,
        hospitalId: data.hospitalId,
        userId: data.userId,
        action: data.action,
        resource: data.resource,
        resourceId: data.resourceId,
        metadata: data.metadata,
      },
    });
  } catch (error) {
    console.error('Failed to write audit log:', error);
  }
};
