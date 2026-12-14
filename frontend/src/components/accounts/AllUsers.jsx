import { useState, useEffect } from "react"
import { Link } from "react-router"
import Input from "../form/input/InputField"
import { DataTable } from "primereact/datatable"
import { Column } from 'primereact/column';
import { Dropdown } from 'primereact/dropdown';
import { Calendar } from 'primereact/calendar';
import { addLocale } from "primereact/api";
import { MultiSelect } from "primereact/multiselect";
import Label from "../form/Label"

import { Users } from "../../backend/users/Users";

export default function AllUsers() {

    addLocale('fr', {
        firstDayOfWeek: 1,
        showMonthAfterYear: false,
        dayNames: ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'],
        dayNamesShort: ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'],
        dayNamesMin: ['D', 'L', 'M', 'M', 'J', 'V', 'S'],
        monthNames: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
        monthNamesShort: ['janv', 'févr', 'mars', 'avril', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'],
        today: 'Aujourd\'hui',
        clear: 'Effacer'
    });

    const savedPagination = JSON.parse(sessionStorage.getItem("paginationState"));

    const [first, setFirst] = useState(savedPagination?.first || 0);
    const [rows, setRows] = useState(savedPagination?.rows || 10);

    const FILTERS_KEY = "allUsersFilters";

    const saveFilters = (filters) => {
        sessionStorage.setItem(FILTERS_KEY, JSON.stringify(filters));
    };

    const loadFilters = () => {
        const stored = sessionStorage.getItem(FILTERS_KEY);
        return stored ? JSON.parse(stored) : null;
    };

    const savedFilters = loadFilters();

    const usersData = new Users()
    const [loadingUsers, setLoadingUsers] = useState(false)
    const [users, setUsers] = useState([])
    const [roles, setRoles] = useState([])
    const [userRoles, setUserRoles] = useState([])
    const [services, setServices] = useState([])
    const [userServices, setUserServices] = useState([])

    const [selectedRoles, setSelectedRoles] = useState(savedFilters?.selectedRoles || []);
    const [roleOptions, setRoleOptions] = useState([])

    const [selectedServices, setSelectedServices] = useState(savedFilters?.selectedServices || []);
    const [serviceOptions, setServiceOptions] = useState([])

    const [globalFilter, setGlobalFilter] = useState(savedFilters?.globalFilter || "")

    const [dateCreation, setDateCreation] = useState(
        savedFilters?.dateCreation
            ? savedFilters.dateCreation.map((d) => new Date(d))
            : null
    );

    useEffect(() => {
        const filters = {
            globalFilter: globalFilter,
            selectedRoles: selectedRoles,
            selectedServices: selectedServices,
            dateCreation: dateCreation?.map(d => d?.toISOString()),
        };
        saveFilters(filters);
    }, [globalFilter, selectedRoles, selectedServices, dateCreation]);

    useEffect(() => {
        const fetchUsers = async () => {
            try {
                setLoadingUsers(true);
                let user_data = await usersData.getAllUsers();
                setUsers(user_data);

                let roles_data = await usersData.getAllRoles();
                setRoles(roles_data);

                const roleOptions = roles_data.map((role) => ({
                    label: role.nom_role.split("_").join(" "),
                    value: role.id_role,
                }));
                setRoleOptions(roleOptions);

                let userRoles_data = await usersData.getAllUserRoles();
                setUserRoles(userRoles_data);

                let services_data = await usersData.getAllServices();
                setServices(services_data);

                const serviceOptions = services_data.map((service) => ({
                    label: service.nom_service,
                    value: service.id,
                }));
                setServiceOptions(serviceOptions);

                let userServices_data = await usersData.getAllUserServices();
                setUserServices(userServices_data);

            } catch (error) {
                console.log("Error fetch users : ", error)
            } finally {
                setLoadingUsers(false);
            }
        }

        fetchUsers();
    }, [])

    const handleClearFilters = () => {
        setGlobalFilter("");
        setSelectedRoles([]);
        setSelectedServices([]);
        setDateCreation(null);
    };

    const formatDate = (date) => {
        const d = new Date(date);
        return d.toLocaleDateString('fr-FR');
    };

    const nomTemplate = (user) => {
        const nom = user.username
        const nomFinal = nom.split(".").map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");

        return (
            <>
                <span className="text-sm">
                    {nomFinal}
                </span>
            </>
        )
    }
    const emailTemplate = (user) => {
        const email = user.email

        return (
            <>
                <span className="text-sm font-bold">
                    {email}
                </span>
            </>
        )
    }
    const serviceTemplate = (user) => {
        // const service_list = userServices.map((userServices => {
        //     if (userServices.user_id == user.id_user) {
        //         return userServices.service_id
        //     }
        //     return []
        // }))

        const userServices = user.user_services.map((item) => {
            return item.services.nom_service
        })

        return (
            <>
                <div className="max-h-40 overflow-y-auto">
                    {userServices.map((service => {

                        let serviceTag = 'px-1 rounded-xl bg-gray-400 text-xs text-black font-semibold'
                        return (
                            <>
                                <div className="flex-col">
                                    <span className={serviceTag}>{service}</span>
                                </div>
                            </>
                        )
                    }))}
                </div>
            </>
        )
    }
    const roleTemplate = (user) => {
        const userRoles = user.user_roles.map((item) => {
            return item.roles.nom_role
        })

        return (
            <>
                <div className="max-h-40 overflow-y-auto grid grid-cols-2">
                    {userRoles.map((role => {

                        const nomRole = role.split("_").join(" ");
                        let roleTag = 'px-1 rounded-xl border bg-gray-100 text-xs text-black font-bold'
                        return (
                            <>
                                <div className="flex-col">
                                    <span className={roleTag}>{nomRole}</span>
                                </div>
                            </>
                        )
                    }))}
                </div>
            </>
        )
    }
    const dateTemplate = (user) => {
        const date = user.created_at

        return (
            <>
                <span className="text-sm font-normal text-gray-600">
                    {formatDate(date)}
                </span>
            </>
        )
    }
    const actionsTemplate = (user) => {
        let linkModify = `/modifier-profil/${user.id_user}`

        return (
            <>
                <span className="flex items-center">
                    <Link to={linkModify}>
                        <button className="mx-1 text-gray-500 text-theme-sm dark:text-gray-400">
                            <i className="pi pi-pencil"></i>
                        </button>
                    </Link>
                </span>
            </>
        )
    }

    const filteredUsers = users.filter((user) => {

        const dateMouvement = new Date(user.created_at);
        const dateMouvementPlus = dateCreation ? new Date(dateCreation[1]) : null;
        dateMouvementPlus?.setDate(dateMouvementPlus.getDate() + 1);
        const nextDay = dateMouvementPlus ? new Date(dateMouvementPlus) : null;

        const matchesGlobalFilter = globalFilter
            ? JSON.stringify(user).toLowerCase().includes(globalFilter.toLowerCase())
            : true;
        const matchesSelectedRoles = selectedRoles.length > 0 ? user.user_roles.some((userRole) => selectedRoles.includes(userRole.roles.id_role)) : true;
        const matchesSelectedServices = selectedServices.length > 0 ? user.user_services.some((userService) => selectedServices.includes(userService.services.id)) : true;
        const matchesDateCreation = dateCreation ? (dateCreation[0] <= dateMouvement && nextDay >= dateMouvement) : true;
        return matchesGlobalFilter && matchesSelectedRoles && matchesSelectedServices && matchesDateCreation;
    });

    return (
        <>
            <div className="rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]">
                <div className="p-6 space-y-7">
                    <div className="flex items-center">
                        <div className="relative w-full">
                            <Input
                                className="pl-10"
                                value={globalFilter}
                                onChange={(e) => setGlobalFilter(e.target.value)}
                                placeholder="Rechercher..."
                            />
                            <span className="absolute top-1/4 left-3"><i className="pi pi-search"></i></span>
                        </div>
                        <span className="pl-4">
                            <button onClick={handleClearFilters}>
                                <i className="pi pi-refresh"></i>
                            </button>
                        </span>
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                        <MultiSelect
                            value={selectedRoles}
                            onChange={(e) => setSelectedRoles(e.value)}
                            options={roleOptions}
                            display="chip"
                            optionLabel="label"
                            maxSelectedLabels={2}
                            placeholder="Filtrer par rôle"
                            className=""
                        />
                        <MultiSelect
                            value={selectedServices}
                            onChange={(e) => setSelectedServices(e.value)}
                            options={serviceOptions}
                            display="chip"
                            optionLabel="label"
                            maxSelectedLabels={2}
                            placeholder="Filtrer par service"
                            className=""
                        />
                    </div>
                    <div className="flex justify-normal flex-wrap gap-3">
                        <div>
                            <Label>Date de création</Label>
                            <Calendar
                                value={dateCreation}
                                onChange={(e) => {
                                    setDateCreation(e.value)
                                }}
                                selectionMode="range"
                                readOnlyInput
                                hideOnRangeSelection
                                locale="fr"
                                dateFormat="dd/mm/yy"
                                placeholder="jj/mm/aaaa - jj/mm/aaaa"
                            />
                        </div>
                    </div>
                </div>
                <div className="">
                    <span className="text-sm text-gray-600 dark:text-gray-300">
                        {filteredUsers.length} utilisateur(s) trouvé(s)
                    </span>
                </div>
                <div className="card">
                    <DataTable
                        value={filteredUsers}
                        loading={loadingUsers}
                        removableSort
                        paginator rows={10} rowsPerPageOptions={[5, 10, 25, 50]}
                        tableStyle={{ minWidth: '50rem' }}
                        emptyMessage="Aucun utilisateur trouvé"
                        className="p-datatable-sm">

                        <Column field="id_user" header="ID" sortable></Column>
                        <Column field="username" header="Nom & Prénom" body={nomTemplate} sortable></Column>
                        <Column field="email" header="Email" body={emailTemplate} sortable></Column>
                        <Column header="Services" body={serviceTemplate}></Column>
                        <Column header="Rôles" body={roleTemplate}></Column>
                        <Column field="created_at" header="Date création" body={dateTemplate} sortable></Column>
                        <Column header="Actions" body={actionsTemplate}></Column>
                    </DataTable>
                </div>

            </div>
        </>
    )
}