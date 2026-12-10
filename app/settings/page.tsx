import { changePassword, importData, setYearFilter, setFiscalYearStart } from '@/app/actions'
import Link from 'next/link'
import { ArrowLeft, KeyRound, CalendarDays } from 'lucide-react'
import PasswordInput from '@/app/login/PasswordInput'
import SettingsForm from './SettingsForm' 
import { SubmitButton } from '@/components/SubmitButton'
import DataManagementClient from './DataManagementClient'
import YearFilterForm from './YearFilterForm' 
import FiscalYearForm from './FiscalYearForm'
import { createClient } from '@/utils/supabase/server'
import { getYearFilter } from '@/utils/year-filter'
import { fiscalYearOf } from '@/utils/fiscal'

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; success?: string }>
}) {
  const { error, success } = await searchParams

  const supabase = await createClient()
  const [{ data: earliestRows }, { data: dailyRows }, { data: daybookRows }, { years: selectedYears, startMonth }] =
    await Promise.all([
      supabase.from('ledger_entries').select('entry_date').order('entry_date', { ascending: true }).limit(1),
      supabase.from('daily_pages').select('work_date').order('work_date', { ascending: true }).limit(1),
      supabase.from('daybook_pages').select('work_date').order('work_date', { ascending: true }).limit(1),
      getYearFilter(),
    ])

  // Years here are financial years (named by the year they start in)
  const todayStr = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Karachi' })
  const currentYear = fiscalYearOf(todayStr, startMonth)
  const fallbackStartYear = currentYear - 1
  // Oldest year across transferred ledger entries AND pending Entry Book / Day Book pages
  const candidateYears = [
    earliestRows?.[0]?.entry_date,
    dailyRows?.[0]?.work_date,
    daybookRows?.[0]?.work_date,
  ]
    .filter(Boolean)
    .map((v) => fiscalYearOf(String(v), startMonth))
    .filter((y) => !Number.isNaN(y))
  const earliestYear = candidateYears.length ? Math.min(...candidateYears) : NaN
  const startYear = !Number.isNaN(earliestYear)
    ? Math.min(earliestYear, fallbackStartYear)
    : fallbackStartYear
  const endYear = currentYear + 1
  const years = Array.from(
    { length: endYear - startYear + 1 },
    (_, i) => (endYear - i).toString()
  )
  const initialSelected = selectedYears === null ? 'All' : selectedYears.join(',')

  return (
    <main className="bg-[#F7F8FA] min-h-screen flex flex-col">
      <div className="bg-[#131924] w-full safe-top px-4 sm:px-6 py-6 sm:py-8 pb-20 sm:pb-24">
        <div className="max-w-2xl mx-auto w-full">
          <Link
            href="/"
            className="text-white opacity-80 hover:opacity-100 transition-opacity px-1 py-5 -ml-1 inline-block"
            title="Back to Home"
          >
            <ArrowLeft size={24} strokeWidth={2.25} />
          </Link>
          <h1 className="text-2xl sm:text-3xl font-bold text-white">Settings</h1>
        </div>
      </div>

      <div className="flex-1 p-4 md:p-6 lg:p-8 max-w-2xl mx-auto w-full -mt-12 sm:-mt-16 pb-20">
        
        {error && <div className="mb-4 p-4 bg-red-50 text-red-700 rounded-2xl text-sm font-medium border border-red-100 shadow-sm">{error}</div>}
        {success && <div className="mb-4 p-4 bg-green-50 text-green-700 rounded-2xl text-sm font-medium border border-green-100 shadow-sm">{success}</div>}

        <div className="bg-white rounded-2xl sm:rounded-3xl border border-[#E5E7EB] shadow-sm p-5 sm:p-8 mb-6">
          <div className="flex items-center gap-3 mb-6">
            <div className="bg-[#131924]/5 p-2 rounded-lg">
              <CalendarDays size={20} strokeWidth={2} className="text-[#131924]" />
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-gray-900">Financial Year Period</h2>
          </div>
          <FiscalYearForm initialMonth={startMonth} exampleYear={currentYear} action={setFiscalYearStart} />
        </div>

        <div className="bg-white rounded-2xl sm:rounded-3xl border border-[#E5E7EB] shadow-sm p-5 sm:p-8 mb-6">
          <div className="flex items-center gap-3 mb-6">
            <div className="bg-[#131924]/5 p-2 rounded-lg">
              <CalendarDays size={20} strokeWidth={2} className="text-[#131924]" />
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-gray-900">Financial Years</h2>
          </div>
          <YearFilterForm 
            years={years} 
            initialSelected={initialSelected} 
            action={setYearFilter} 
            startMonth={startMonth}
          />
        </div>

        <div className="bg-white rounded-2xl sm:rounded-3xl border border-[#E5E7EB] shadow-sm p-5 sm:p-8 mb-6">
          <div className="flex items-center gap-3 mb-6">
            <div className="bg-[#131924]/5 p-2 rounded-lg">
              <KeyRound size={20} strokeWidth={2} className="text-[#131924]" />
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-gray-900">Change Password</h2>
          </div>

          <SettingsForm action={changePassword}>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Old Password</label>
              <PasswordInput name="oldPassword" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">New Password</label>
              <PasswordInput name="newPassword" minLength={6} />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Confirm New Password</label>
              <PasswordInput name="confirmPassword" minLength={6} />
            </div>
            <SubmitButton>Update Password</SubmitButton>
          </SettingsForm>
        </div>

        <DataManagementClient importAction={importData} />
      </div>
    </main>
  )
}