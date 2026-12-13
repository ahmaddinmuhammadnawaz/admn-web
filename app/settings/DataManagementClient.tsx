'use client'

import { Database } from 'lucide-react'
import BackupExportPanel from '@/components/BackupExportPanel'
import RestoreBackupPanel from '@/components/RestoreBackupPanel'

export default function DataManagementClient() {
  return (
    <div className="bg-white rounded-2xl sm:rounded-3xl border border-[#E5E7EB] shadow-sm p-5 sm:p-8 mt-6">
      <div className="flex items-center gap-3 mb-6">
        <div className="bg-[#131924]/5 p-2 rounded-lg">
          <Database size={20} strokeWidth={2} className="text-[#131924]" />
        </div>
        <h2 className="text-lg sm:text-xl font-bold text-gray-900">Data Backup & Restore</h2>
      </div>

      <div className="flex flex-col gap-6">
        <BackupExportPanel />
        <RestoreBackupPanel />
      </div>
    </div>
  )
}
